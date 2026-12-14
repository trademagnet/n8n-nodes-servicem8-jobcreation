/**
 * Contact Lookup Operations
 * Find existing contacts by email / mobile / phone.
 *
 * ServiceM8 stores phone numbers exactly as typed ("0412345678", "+61412345678",
 * "0412 345 678"...) and OData `eq` only matches exact strings, so contacts are
 * fetched once per run and compared on normalised keys instead.
 */

import type { IExecuteFunctions } from 'n8n-workflow';
import type { ServiceM8Contact } from '../../types';
import { getAllContacts } from '../../helpers/runCache';
import { phoneMatchKey } from '../../helpers/phoneUtils';

export interface ContactLookupResult {
	existingContact: ServiceM8Contact | null;
	allMatchingContacts: ServiceM8Contact[];
	foundByField: 'email' | 'mobile' | 'phone' | null;
}

export interface ContactIdentifiers {
	email: string | null;
	mobile: string | null;
	phone: string | null;
}

const MIN_PHONE_KEY_LENGTH = 8;

function keysOf(contact: ServiceM8Contact): { email: string; phones: string[] } {
	return {
		email: (contact.email || '').trim().toLowerCase(),
		phones: [contact.mobile, contact.phone]
			.map((p) => phoneMatchKey(p))
			.filter((k) => k.length >= MIN_PHONE_KEY_LENGTH),
	};
}

export function matchContacts(
	contacts: ServiceM8Contact[],
	identifiers: ContactIdentifiers,
): ContactLookupResult {
	const email = identifiers.email ? identifiers.email.trim().toLowerCase() : '';
	const mobileKey = phoneMatchKey(identifiers.mobile);
	const phoneKey = phoneMatchKey(identifiers.phone);
	const usableMobile = mobileKey.length >= MIN_PHONE_KEY_LENGTH ? mobileKey : '';
	const usablePhone = phoneKey.length >= MIN_PHONE_KEY_LENGTH ? phoneKey : '';

	const byEmail: ServiceM8Contact[] = [];
	const byMobile: ServiceM8Contact[] = [];
	const byPhone: ServiceM8Contact[] = [];

	for (const c of contacts) {
		if (c.active !== undefined && Number(c.active) !== 1) continue;
		const k = keysOf(c);
		if (email && k.email === email) byEmail.push(c);
		else if (usableMobile && k.phones.includes(usableMobile)) byMobile.push(c);
		else if (usablePhone && k.phones.includes(usablePhone)) byPhone.push(c);
	}

	const all = [...byEmail, ...byMobile, ...byPhone];
	const foundByField = byEmail.length ? 'email' : byMobile.length ? 'mobile' : byPhone.length ? 'phone' : null;

	return {
		existingContact: all[0] ?? null,
		allMatchingContacts: all,
		foundByField,
	};
}

/**
 * Look up existing contacts by ANY of email/mobile/phone.
 */
export async function lookupContact(
	context: IExecuteFunctions,
	identifiers: ContactIdentifiers,
): Promise<ContactLookupResult> {
	if (!identifiers.email && !identifiers.mobile && !identifiers.phone) {
		return { existingContact: null, allMatchingContacts: [], foundByField: null };
	}
	const contacts = await getAllContacts(context);
	return matchContacts(contacts, identifiers);
}

/**
 * Check if a contact with any of the given identifiers already exists on a client.
 */
export async function checkContactExistsOnClient(
	context: IExecuteFunctions,
	clientUuid: string,
	identifiers: ContactIdentifiers,
): Promise<ServiceM8Contact | null> {
	if (!identifiers.email && !identifiers.mobile && !identifiers.phone) {
		return null;
	}
	const contacts = (await getAllContacts(context)).filter((c) => c.company_uuid === clientUuid);
	return matchContacts(contacts, identifiers).existingContact;
}
