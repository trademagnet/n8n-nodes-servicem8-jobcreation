import { deriveUuid, fingerprint } from '../nodes/ServiceM8JobCreation/helpers/idempotency';
import { resolveReferences, toTokens, isUuid } from '../nodes/ServiceM8JobCreation/helpers/references';
import { derivePhonesLiberal, phoneMatchKey } from '../nodes/ServiceM8JobCreation/helpers/phoneUtils';
import { normalizeEmail, normalizeJobStatus, truncateUtf8 } from '../nodes/ServiceM8JobCreation/operations/create/inputProcessor';
import { matchContacts } from '../nodes/ServiceM8JobCreation/operations/create/contactLookup';
import { parseHttpError } from '../nodes/ServiceM8JobCreation/helpers/api';
import { normalizeForMatching } from '../nodes/ServiceM8JobCreation/helpers/addressUtils';
import { findBestMatchingClient } from '../nodes/ServiceM8JobCreation/helpers/clientMatcher';
import type { ServiceM8Contact } from '../nodes/ServiceM8JobCreation/types';

describe('idempotency', () => {
	it('derives the same uuid for the same seed and role', () => {
		expect(deriveUuid('seed', 'job')).toBe(deriveUuid('seed', 'job'));
		expect(deriveUuid('seed', 'job')).not.toBe(deriveUuid('seed', 'client'));
		expect(deriveUuid('seed', 'job')).not.toBe(deriveUuid('seed2', 'job'));
	});
	it('produces valid uuids', () => {
		expect(isUuid(deriveUuid('x', 'y'))).toBe(true);
		expect(deriveUuid('x', 'y')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
	});
	it('fingerprints ignore key order', () => {
		expect(fingerprint({ a: 1, b: [1, 2] })).toBe(fingerprint({ b: [1, 2], a: 1 }));
		expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }));
	});
});

describe('references', () => {
	const badges = [
		{ uuid: 'f15667a3-4a8c-4c48-8219-2212044e701b', name: 'Warranty' },
		{ uuid: '7a063f63-59c6-4db2-ac47-2212032eb4db', name: 'VIP' },
		{ uuid: 'b5b26c1d-165a-4f74-899c-221208f8d6bb', name: 'Take Payment  Facilities' },
	];
	it('accepts arrays of uuids', () => {
		const r = resolveReferences(badges, ['f15667a3-4a8c-4c48-8219-2212044e701b', '7A063F63-59C6-4DB2-AC47-2212032EB4DB']);
		expect(r.resolved.map((b) => b.name)).toEqual(['Warranty', 'VIP']);
		expect(r.missing).toEqual([]);
	});
	it('accepts mixed names and uuids in a comma string', () => {
		const r = resolveReferences(badges, 'vip, f15667a3-4a8c-4c48-8219-2212044e701b, Nope');
		expect(r.resolved.map((b) => b.name)).toEqual(['VIP', 'Warranty']);
		expect(r.missing).toEqual(['Nope']);
	});
	it('accepts JSON array strings and collapses spacing', () => {
		const r = resolveReferences(badges, '["take payment facilities"]');
		expect(r.resolved.map((b) => b.name)).toEqual(['Take Payment  Facilities']);
	});
	it('dedupes and ignores empties', () => {
		expect(resolveReferences(badges, ['VIP', 'vip', '', null]).resolved).toHaveLength(1);
		expect(toTokens(undefined)).toEqual([]);
		expect(toTokens([{ uuid: 'abc' }, { name: 'VIP' }])).toEqual(['abc', 'VIP']);
	});
	it('reports a uuid that does not exist as missing', () => {
		const r = resolveReferences(badges, '00000000-0000-4000-8000-000000000000');
		expect(r.missing).toEqual(['00000000-0000-4000-8000-000000000000']);
	});
});

describe('phones', () => {
	it('matches the formats ServiceM8 tenants actually store', () => {
		const key = phoneMatchKey('0412345678');
		for (const v of ['+61412345678', '0412 345 678', '+61 412 345 678', '61412345678', '412345678']) {
			expect(phoneMatchKey(v)).toBe(key);
		}
		expect(phoneMatchKey('(02) 9876 5432')).toBe(phoneMatchKey('+61 2 9876 5432'));
	});
	it('keeps 1300 / overseas numbers instead of dropping them', () => {
		expect(derivePhonesLiberal('1300 123 456', '').phone).toBe('1300123456');
		const nz = derivePhonesLiberal('', '+64 21 123 4567');
		expect(nz.mobile).toBe('+64211234567');
		expect(nz.warnings.length).toBe(1);
	});
	it('still normalises Australian numbers silently', () => {
		const r = derivePhonesLiberal('02 9876 5432', '+61 412 345 678');
		expect(r).toEqual({ phone: '0298765432', mobile: '0412345678', warnings: [] });
	});
	it('keeps a second mobile given in the phone field', () => {
		const r = derivePhonesLiberal('0412345678', '0498765432');
		expect(r.mobile).toBe('0498765432');
		expect(r.phone).toBe('0412345678');
		expect(r.warnings).toEqual([]);
	});
	it('warns about garbage', () => {
		const r = derivePhonesLiberal('call me', '');
		expect(r.phone).toBeNull();
		expect(r.warnings.length).toBe(1);
	});
});

describe('email', () => {
	it('cleans common messy input', () => {
		expect(normalizeEmail('Jane Smith <Jane@Example.COM>').email).toBe('jane@example.com');
		expect(normalizeEmail('mailto:jane@example.com').email).toBe('jane@example.com');
		expect(normalizeEmail('  JANE@EXAMPLE.COM. ').email).toBe('jane@example.com');
	});
	it('takes the first of several, with a warning', () => {
		const r = normalizeEmail('a@x.com; b@y.com');
		expect(r.email).toBe('a@x.com');
		expect(r.warning).toBeDefined();
	});
	it('drops invalid addresses with a warning instead of failing', () => {
		const r = normalizeEmail('not an email');
		expect(r.email).toBe('');
		expect(r.warning).toBeDefined();
		expect(normalizeEmail('').warning).toBeUndefined();
	});
});

describe('job status', () => {
	it('maps any case and common aliases', () => {
		expect(normalizeJobStatus('quote')).toBe('Quote');
		expect(normalizeJobStatus('WORK ORDER')).toBe('Work Order');
		expect(normalizeJobStatus('work_order')).toBe('Work Order');
		expect(normalizeJobStatus('WO')).toBe('Work Order');
		expect(normalizeJobStatus('Complete')).toBe('Completed');
		expect(normalizeJobStatus('')).toBe('Quote');
		expect(normalizeJobStatus(undefined)).toBe('Quote');
	});
	it('rejects statuses ServiceM8 does not have', () => {
		expect(normalizeJobStatus('In Progress')).toBeNull();
		expect(normalizeJobStatus('Nope')).toBeNull();
	});
});

describe('truncateUtf8', () => {
	it('fits the byte limit without splitting characters', () => {
		const out = truncateUtf8('é'.repeat(40000), 65535);
		expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(65535);
		expect(out).not.toMatch(/�/);
		expect(truncateUtf8('short', 65535)).toBe('short');
	});
});

describe('contact matching', () => {
	const c = (uuid: string, o: Partial<ServiceM8Contact>): ServiceM8Contact => ({
		uuid, company_uuid: 'co-' + uuid, first: '', last: '', email: '', phone: '', mobile: '', type: 'BILLING', active: 1, ...o,
	});
	const contacts = [
		c('1', { email: 'Jane@Example.com' }),
		c('2', { mobile: '+61 412 345 678' }),
		c('3', { phone: '0412345678' }),
		c('4', { mobile: '0499999999', active: 0 }),
	];
	it('matches email case-insensitively and ranks it first', () => {
		const r = matchContacts(contacts, { email: 'jane@example.com', mobile: '0412345678', phone: null });
		expect(r.allMatchingContacts.map((x) => x.uuid)).toEqual(['1', '2', '3']);
		expect(r.foundByField).toBe('email');
	});
	it('matches a mobile stored in either field and in any format', () => {
		const r = matchContacts(contacts, { email: null, mobile: '0412 345 678', phone: null });
		expect(r.allMatchingContacts.map((x) => x.uuid)).toEqual(['2', '3']);
	});
	it('ignores inactive contacts', () => {
		expect(matchContacts(contacts, { email: null, mobile: '0499999999', phone: null }).existingContact).toBeNull();
	});
});

describe('names', () => {
	it('does not collapse non-Latin names to empty', () => {
		expect(normalizeForMatching('王伟')).not.toBe('');
		expect(normalizeForMatching('Zoë')).toBe('zoe');
		const clients = [{ uuid: 'a', name: '李娜' } as any];
		expect(findBestMatchingClient('王伟', clients).client).toBeNull();
		expect(findBestMatchingClient('!!!', [{ uuid: 'b', name: '???' } as any]).client).toBeNull();
	});
});

describe('parseHttpError', () => {
	it('reads ServiceM8 messages from n8n-wrapped axios errors', () => {
		const err = {
			message: 'Request failed with status code 400',
			cause: { response: { status: 400, data: { errorCode: 400, message: 'Job status is not valid' }, headers: {} } },
		};
		expect(parseHttpError(err)).toMatchObject({ status: 400, apiMessage: 'Job status is not valid' });
	});
	it('reads Retry-After and network codes', () => {
		expect(parseHttpError({ cause: { response: { status: 429, headers: { 'retry-after': '3' } } } }).retryAfterMs).toBe(3000);
		expect(parseHttpError({ cause: { code: 'ECONNRESET' } }).networkCode).toBe('ECONNRESET');
	});
});
