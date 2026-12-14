/**
 * Input Processing Operations
 * Extracts and normalizes input parameters, classifies business/person.
 *
 * Validation is deliberately forgiving: anything ServiceM8 will accept is let
 * through and tidied up, with a note in `warnings`. Only input ServiceM8 would
 * reject (an unknown job status) stops the item, before anything is created.
 */

import type { IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import type { AddressParts } from '../../types';
import { derivePhonesLiberal } from '../../helpers/phoneUtils';
import {
	buildAddressString,
	parseAddressFromInput,
	hasAddressContent,
} from '../../helpers/addressUtils';
import { buildClientName, type NameFormat } from '../../helpers/clientMatcher';
import type { DuplicateProtection } from '../../helpers/idempotency';

export type AttachmentMode = 'allBinary' | 'urlList' | 'manual';

export interface AttachmentInputParams {
	sourceType: 'binary' | 'url';
	binaryPropertyName?: string;
	fileUrl?: string;
	fileName?: string;
	fileType?: string;
}

export interface ProcessedInput {
	// Contact info
	firstName: string;
	lastName: string;
	email: string;
	phone: string | null;
	mobile: string | null;

	// Business info
	businessName: string;

	// Classification
	clientName: string;
	isBusiness: boolean;
	kind: 'business' | 'person';
	isIndividual: number;

	// Addresses
	clientAddressParts: AddressParts;
	clientAddress: string;
	jobAddressParts: AddressParts;
	jobAddress: string;

	// Job info
	jobDetails: string;
	jobStatus: string;

	// Contact lookup
	contactLookupField: 'email' | 'mobile' | 'phone' | null;

	// Category / badges / queue: raw input (uuid, name, list...) resolved later
	enableCategory: boolean;
	categoryInput: unknown;
	enableBadges: boolean;
	badgesInput: unknown;
	enableQueue: boolean;
	queueInput: unknown;

	enableNotifications: boolean;
	notificationRecipientsInput: any;

	enableAttachments: boolean;
	attachmentMode: AttachmentMode;
	attachmentUrlList: string;
	attachmentsInput: { attachment?: AttachmentInputParams[] };

	enableCustomNote: boolean;
	customNoteContent: string;

	// Additional options
	nameFormat: NameFormat;
	returnHeaders: boolean;
	duplicateProtection: DuplicateProtection;
	idempotencyKey: string;

	/** Things the node tidied up or ignored. */
	warnings: string[];
	/** The values that identify this request, used for duplicate protection. */
	fingerprintSource: Record<string, unknown>;
}

const JOB_STATUSES: Record<string, string> = {
	quote: 'Quote',
	quotes: 'Quote',
	estimate: 'Quote',
	lead: 'Quote',
	workorder: 'Work Order',
	wo: 'Work Order',
	job: 'Work Order',
	completed: 'Completed',
	complete: 'Completed',
	done: 'Completed',
	unsuccessful: 'Unsuccessful',
	lost: 'Unsuccessful',
	cancelled: 'Unsuccessful',
	canceled: 'Unsuccessful',
};

/**
 * Map any reasonable spelling of a job status to the exact value ServiceM8
 * accepts (it is case-sensitive). Returns null for unknown values.
 */
export function normalizeJobStatus(value: unknown): string | null {
	const key = String(value ?? '').toLowerCase().replace(/[^a-z]/g, '');
	if (!key) return 'Quote';
	return JOB_STATUSES[key] ?? null;
}

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;

/**
 * Pull a usable email address out of messy input: "Jane <jane@x.com>",
 * "mailto:jane@x.com", "JANE@X.COM ", "a@x.com, b@y.com".
 */
export function normalizeEmail(raw: unknown): { email: string; warning?: string } {
	const text = String(raw ?? '').trim();
	if (!text) return { email: '' };

	const candidates = text
		.replace(/mailto:/gi, '')
		.split(/[\s,;<>()"']+/)
		.map((t) => t.trim().replace(/\.$/, '').toLowerCase())
		.filter(Boolean);
	const valid = candidates.filter((c) => EMAIL_RE.test(c));

	if (valid.length === 0) {
		return { email: '', warning: `Email "${text}" is not a valid email address and was ignored` };
	}
	if (valid.length > 1) {
		return { email: valid[0], warning: `Several emails supplied; used "${valid[0]}"` };
	}
	return { email: valid[0] };
}

/** ServiceM8 rejects a job description over 65,535 bytes. */
export const MAX_DESCRIPTION_BYTES = 65535;

/**
 * Trim text to fit a byte limit without cutting a multi-byte character in half.
 */
export function truncateUtf8(text: string, maxBytes: number, suffix = '\n…[trimmed to fit ServiceM8]'): string {
	if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
	const budget = maxBytes - Buffer.byteLength(suffix, 'utf8');
	let out = '';
	let used = 0;
	for (const ch of text) {
		const size = Buffer.byteLength(ch, 'utf8');
		if (used + size > budget) break;
		out += ch;
		used += size;
	}
	return out + suffix;
}

function str(value: unknown): string {
	if (value === undefined || value === null) return '';
	return String(value).replace(/\s+/g, ' ').trim();
}

/**
 * Extract and process all input parameters for a single item
 */
export function processInput(
	context: IExecuteFunctions,
	itemIndex: number,
): ProcessedInput {
	const warnings: string[] = [];
	const get = <T>(name: string, fallback: T): T =>
		context.getNodeParameter(name, itemIndex, fallback) as T;

	// ========== BASIC PARAMETERS ==========
	let firstName = str(get('firstName', ''));
	let lastName = str(get('lastName', ''));
	const rawEmail = get<unknown>('email', '');
	const inputPhone = str(get('phone', ''));
	const inputMobile = str(get('mobile', ''));
	const businessName = str(get('businessName', ''));
	const clientAddressInput = get<any>('clientAddress', {});
	const jobAddressSameAsClient = get('jobAddressSameAsClient', true);
	const jobAddressInput = get<any>('jobAddress', {});
	const rawJobDetails = String(get<unknown>('jobDetails', '') ?? '').trim();
	const jobDetails = truncateUtf8(rawJobDetails, MAX_DESCRIPTION_BYTES);
	if (jobDetails !== rawJobDetails) {
		warnings.push(
			`Job Details was ${Buffer.byteLength(rawJobDetails, 'utf8')} bytes; trimmed to ServiceM8's ${MAX_DESCRIPTION_BYTES}-byte limit`,
		);
	}
	const rawStatus = get<unknown>('jobStatus', 'Quote');

	// ========== OPTIONAL FEATURES ==========
	const enableCategory = get('enableCategory', false);
	const categoryDynamic = enableCategory ? get('categoryDynamic', false) : false;
	const categoryInput: unknown = enableCategory
		? categoryDynamic
			? get<unknown>('categoryName', '')
			: get<unknown>('category', '')
		: '';

	const enableBadges = get('enableBadges', false);
	const badgesDynamic = enableBadges ? get('badgesDynamic', false) : false;
	const badgesInput: unknown = enableBadges
		? badgesDynamic
			? get<unknown>('badgeNames', '')
			: get<unknown>('badges', [])
		: [];

	const enableQueue = get('enableQueue', false);
	const queueDynamic = enableQueue ? get('queueDynamic', false) : false;
	const queueInput: unknown = enableQueue
		? queueDynamic
			? get<unknown>('queueName', '')
			: get<unknown>('queue', '')
		: '';

	const enableNotifications = get('enableNotifications', false);
	const notificationRecipientsInput = enableNotifications ? get<any>('notificationRecipients', {}) : {};

	const enableAttachments = get('enableAttachments', false);
	const attachmentMode = enableAttachments ? get<AttachmentMode>('attachmentMode', 'allBinary') : 'allBinary';
	const attachmentUrlList =
		enableAttachments && attachmentMode === 'urlList' ? get<any>('attachmentUrlList', '') : '';
	const attachmentsInput =
		enableAttachments && attachmentMode === 'manual'
			? get<{ attachment?: AttachmentInputParams[] }>('attachments', {})
			: {};

	const enableCustomNote = get('enableCustomNote', false);
	const customNoteContent = enableCustomNote ? String(get<unknown>('customNoteContent', '') ?? '') : '';

	// ========== ADDITIONAL OPTIONS ==========
	const additionalOptions = get<{
		nameFormat?: NameFormat;
		returnHeaders?: boolean;
		duplicateProtection?: DuplicateProtection;
		idempotencyKey?: string;
	}>('additionalOptions', {});
	const nameFormat = additionalOptions.nameFormat ?? 'firstLast';
	const returnHeaders = additionalOptions.returnHeaders ?? false;
	const idempotencyKey = str(additionalOptions.idempotencyKey);
	const duplicateProtection: DuplicateProtection =
		additionalOptions.duplicateProtection ?? (idempotencyKey ? 'custom' : 'input');

	// ========== JOB STATUS ==========
	const jobStatus = normalizeJobStatus(rawStatus);
	if (!jobStatus) {
		throw new NodeOperationError(
			context.getNode(),
			`Job Status "${String(rawStatus)}" is not a ServiceM8 status`,
			{
				itemIndex,
				description:
					'Use one of: Quote, Work Order, Completed, Unsuccessful (any case). Nothing was created in ServiceM8.',
			},
		);
	}
	if (str(rawStatus) && str(rawStatus) !== jobStatus) {
		warnings.push(`Job Status "${str(rawStatus)}" interpreted as "${jobStatus}"`);
	}

	// ========== EMAIL ==========
	const { email, warning: emailWarning } = normalizeEmail(rawEmail);
	if (emailWarning) warnings.push(emailWarning);

	// ========== PHONES ==========
	const phones = derivePhonesLiberal(inputPhone, inputMobile);
	warnings.push(...phones.warnings);
	const { mobile, phone } = phones;

	// ========== NAMES ==========
	if (!firstName && !lastName && !businessName) {
		const fallback =
			(email && email.split('@')[0].replace(/[._-]+/g, ' ').trim()) || mobile || phone || 'Unknown Customer';
		firstName = fallback;
		warnings.push(`No name supplied; used "${fallback}" as the contact name`);
	}
	if (!email && !mobile && !phone) {
		warnings.push(
			'No usable email, mobile or phone, so the contact could not be matched to an existing one',
		);
	}

	// ServiceM8 stores job, client and contact text as Latin characters only:
	// Chinese, Arabic, emoji etc. become "?". (Notes keep them.)
	const unsupported = [firstName, lastName, businessName, rawJobDetails]
		.join(' ')
		.match(/[^\u0000-\u024F\u1E00-\u1EFF\u2000-\u206F\u20A0-\u20CF\u2100-\u214F]/gu);
	if (unsupported) {
		warnings.push(
			`ServiceM8 cannot store some characters (${[...new Set(unsupported)].slice(0, 5).join(' ')}); they will show as "?" in the client, contact or job description`,
		);
	}

	// ========== ADDRESSES ==========
	const clientAddressParts = parseAddressFromInput(clientAddressInput);
	const clientAddress = buildAddressString(clientAddressParts);

	let jobAddressParts = clientAddressParts;
	let jobAddress = clientAddress;
	if (!jobAddressSameAsClient) {
		const parsedJobAddress = parseAddressFromInput(jobAddressInput);
		if (hasAddressContent(parsedJobAddress)) {
			jobAddressParts = parsedJobAddress;
			jobAddress = buildAddressString(parsedJobAddress);
		}
	}

	// ========== CLASSIFY BUSINESS/PERSON ==========
	const { name: clientName, isBusiness } = buildClientName(
		firstName,
		lastName,
		businessName,
		email,
		nameFormat,
	);
	const kind = isBusiness ? 'business' : 'person';
	const isIndividual = isBusiness ? 0 : 1;

	const contactLookupField: ProcessedInput['contactLookupField'] = email
		? 'email'
		: mobile
		? 'mobile'
		: phone
		? 'phone'
		: null;

	const fingerprintSource = {
		firstName,
		lastName,
		businessName,
		email,
		mobile,
		phone,
		clientAddress,
		jobAddress,
		jobDetails,
		jobStatus,
	};

	return {
		firstName,
		lastName,
		email,
		phone,
		mobile,
		businessName,
		clientName,
		isBusiness,
		kind,
		isIndividual,
		clientAddressParts,
		clientAddress,
		jobAddressParts,
		jobAddress,
		jobDetails,
		jobStatus,
		contactLookupField,
		enableCategory,
		categoryInput,
		enableBadges,
		badgesInput,
		enableQueue,
		queueInput,
		enableNotifications,
		notificationRecipientsInput,
		enableAttachments,
		attachmentMode,
		attachmentUrlList,
		attachmentsInput,
		enableCustomNote,
		customNoteContent,
		nameFormat,
		returnHeaders,
		duplicateProtection,
		idempotencyKey,
		warnings,
		fingerprintSource,
	};
}
