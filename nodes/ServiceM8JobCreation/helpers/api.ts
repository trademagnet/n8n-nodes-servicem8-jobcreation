/**
 * ServiceM8 API Helper Functions
 *
 * Every create call in this node sends a client-generated `uuid`. ServiceM8
 * treats a POST with an existing uuid as an update, so repeating a create
 * (n8n Retry on Fail, a network retry, a re-run with the same Idempotency Key)
 * updates the record instead of creating a duplicate. That is what makes the
 * automatic retries below safe.
 */

import type {
	IExecuteFunctions,
	ILoadOptionsFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, sleep } from 'n8n-workflow';

const BASE_URL = 'https://api.servicem8.com';

/**
 * How a request may be retried automatically on a transient failure.
 * - safe: GETs and uuid-carrying POSTs. Retried on 429, 5xx and network errors.
 * - rejectedOnly: requests with side effects that cannot be repeated (email, SMS).
 *   Retried only on 429, where ServiceM8 refused the request before doing anything.
 * - none: never retried here.
 */
export type RetryPolicy = 'safe' | 'rejectedOnly' | 'none';

export interface ServiceM8RequestOptions {
	method?: IHttpRequestMethods;
	endpoint: string;
	body?: Record<string, unknown>;
	query?: Record<string, string>;
	returnFullResponse?: boolean;
	retry?: RetryPolicy;
	/** Item index, so errors point at the right item in the n8n UI. */
	itemIndex?: number;
}

const MAX_ATTEMPTS = 4;
const RETRYABLE_NETWORK_CODES = new Set([
	'ECONNRESET',
	'ETIMEDOUT',
	'ECONNABORTED',
	'ECONNREFUSED',
	'EPIPE',
	'EAI_AGAIN',
	'ENETUNREACH',
	'ERR_SOCKET_CONNECTION_TIMEOUT',
]);

interface ParsedHttpError {
	status: number | null;
	apiMessage: string;
	networkCode: string | null;
	retryAfterMs: number | null;
}

/**
 * Pull the status, ServiceM8's own error message and any Retry-After out of
 * whatever n8n threw. n8n wraps the axios error in a NodeApiError, so the
 * response sits on `cause.response`.
 */
export function parseHttpError(error: unknown): ParsedHttpError {
	const e = error as Record<string, any>;
	const candidates = [e, e?.cause, e?.cause?.cause].filter(Boolean);

	let status: number | null = null;
	let apiMessage = '';
	let networkCode: string | null = null;
	let retryAfterMs: number | null = null;

	for (const c of candidates) {
		const response = c.response;
		if (status === null) {
			const s = Number(response?.status ?? response?.statusCode ?? c.httpCode ?? c.statusCode);
			if (Number.isFinite(s) && s > 0) status = s;
		}
		if (!apiMessage) {
			const data = response?.data ?? response?.body;
			const parsed = typeof data === 'string' ? safeJson(data) : data;
			if (parsed && typeof parsed === 'object' && typeof parsed.message === 'string') {
				apiMessage = parsed.message;
			} else if (typeof data === 'string' && data.trim() && data.length < 500) {
				apiMessage = data.trim();
			}
		}
		if (!networkCode && typeof c.code === 'string' && RETRYABLE_NETWORK_CODES.has(c.code)) {
			networkCode = c.code;
		}
		if (retryAfterMs === null) {
			const ra = response?.headers?.['retry-after'];
			if (ra !== undefined) {
				const secs = Number(ra);
				if (Number.isFinite(secs)) retryAfterMs = secs * 1000;
			}
		}
	}

	return { status, apiMessage, networkCode, retryAfterMs };
}

function safeJson(text: string): any {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

function isRetryable(parsed: ParsedHttpError, policy: RetryPolicy): boolean {
	if (policy === 'none') return false;
	if (parsed.status === 429) return true;
	if (policy === 'rejectedOnly') return false;
	if (parsed.networkCode) return true;
	return parsed.status !== null && parsed.status >= 500 && parsed.status !== 501;
}

function hintForStatus(status: number | null): string {
	switch (status) {
		case 400:
			return 'ServiceM8 rejected the data sent. Check the field named in the message.';
		case 401:
			return 'The API key was rejected. Check the ServiceM8 credential (Settings > API Keys in ServiceM8).';
		case 403:
			return 'The API key does not have permission for this action. Check the key\'s access in ServiceM8.';
		case 404:
			return 'The record does not exist, or was deleted in ServiceM8.';
		case 429:
			return 'ServiceM8 rate limit reached and retries ran out. Slow the workflow down or process fewer items at once.';
		default:
			return status !== null && status >= 500
				? 'ServiceM8 had a server problem and retries ran out. Try again shortly.'
				: '';
	}
}

/**
 * Make an authenticated request to the ServiceM8 API, retrying transient failures.
 */
export async function serviceM8Request(
	context: IExecuteFunctions | ILoadOptionsFunctions,
	options: ServiceM8RequestOptions,
): Promise<unknown> {
	const { method = 'GET', endpoint, body, query, returnFullResponse = false, itemIndex } = options;
	const policy: RetryPolicy = options.retry ?? (method === 'GET' ? 'safe' : 'none');

	const requestOptions: IHttpRequestOptions = {
		method,
		url: `${BASE_URL}${endpoint}`,
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
		},
		json: true,
		returnFullResponse,
	};
	if (body) requestOptions.body = body;
	if (query) requestOptions.qs = query;

	for (let attempt = 1; ; attempt++) {
		try {
			return await context.helpers.httpRequestWithAuthentication.call(
				context,
				'serviceM8Api',
				requestOptions,
			);
		} catch (error) {
			const parsed = parseHttpError(error);
			if (attempt < MAX_ATTEMPTS && isRetryable(parsed, policy)) {
				const backoff = Math.min(1000 * 2 ** (attempt - 1), 8000);
				await sleep(Math.min(parsed.retryAfterMs ?? backoff, 30000));
				continue;
			}
			throw toServiceM8Error(context, error, parsed, method, endpoint, itemIndex);
		}
	}
}

export function toServiceM8Error(
	context: IExecuteFunctions | ILoadOptionsFunctions,
	error: unknown,
	parsed: ParsedHttpError,
	method: string,
	endpoint: string,
	itemIndex?: number,
): NodeApiError {
	const detail =
		parsed.apiMessage ||
		(parsed.networkCode ? `network error ${parsed.networkCode}` : (error as Error)?.message) ||
		'unknown error';
	const statusText = parsed.status !== null ? ` (HTTP ${parsed.status})` : '';
	const hint = hintForStatus(parsed.status);
	return new NodeApiError(context.getNode(), (error ?? {}) as JsonObject, {
		message: `ServiceM8 ${method} ${endpoint.split('?')[0]} failed${statusText}: ${detail}`,
		description: hint || undefined,
		httpCode: parsed.status !== null ? String(parsed.status) : undefined,
		itemIndex,
	});
}

/**
 * GET a single record by uuid, returning null when it does not exist.
 */
export async function getRecordOrNull<T = Record<string, unknown>>(
	context: IExecuteFunctions,
	objectName: string,
	uuid: string,
): Promise<T | null> {
	try {
		return (await serviceM8Request(context, {
			method: 'GET',
			endpoint: `/api_1.0/${objectName}/${uuid}.json`,
		})) as T;
	} catch (error) {
		if ((error as NodeApiError).httpCode === '404') return null;
		throw error;
	}
}

/**
 * Extract UUID from response headers (for POST requests that return x-record-uuid)
 */
export function extractUuidFromResponse(response: unknown): string | null {
	if (!response || typeof response !== 'object') {
		return null;
	}
	const fullResponse = response as { headers?: Record<string, string>; body?: unknown };
	if (fullResponse.headers?.['x-record-uuid']) {
		return fullResponse.headers['x-record-uuid'];
	}
	const directResponse = response as { uuid?: string };
	if (directResponse.uuid) {
		return directResponse.uuid;
	}
	return null;
}

/**
 * Build OData $filter query parameter
 */
export interface FilterCondition {
	field: string;
	operator: 'eq' | 'ne' | 'gt' | 'lt' | 'ge' | 'le';
	value: string | number;
}

export function buildODataFilter(conditions: FilterCondition[]): string {
	return conditions
		.map((c) => {
			const value = typeof c.value === 'string' ? `'${escapeOData(c.value)}'` : c.value;
			return `${c.field} ${c.operator} ${value}`;
		})
		.join(' and ');
}

/**
 * Escape single quotes for OData filter values
 */
export function escapeOData(value: string): string {
	return value.replace(/'/g, "''");
}

/**
 * Parse API response to ensure it's always an array
 */
export function parseArrayResponse<T>(response: unknown): T[] {
	if (Array.isArray(response)) {
		return response as T[];
	}
	if (response && typeof response === 'object' && 'uuid' in response) {
		return [response as T];
	}
	return [];
}

/**
 * Create (or, if `uuid` already exists, update) a record with a known uuid.
 * Safe to repeat, so it is retried on transient errors.
 */
export async function upsertRecord(
	context: IExecuteFunctions,
	objectName: string,
	uuid: string,
	body: Record<string, unknown>,
	itemIndex?: number,
): Promise<string> {
	const response = await serviceM8Request(context, {
		method: 'POST',
		endpoint: `/api_1.0/${objectName}.json`,
		body: { ...body, uuid },
		returnFullResponse: true,
		retry: 'safe',
		itemIndex,
	});
	return extractUuidFromResponse(response) ?? uuid;
}

/**
 * Create a company (client) in ServiceM8
 */
export async function createClient(
	context: IExecuteFunctions,
	uuid: string,
	data: {
		name: string;
		is_individual: number;
		address?: string;
		address_street?: string;
		address_city?: string;
		address_state?: string;
		address_postcode?: string;
		address_country?: string;
	},
	itemIndex?: number,
): Promise<string> {
	const body: Record<string, unknown> = {
		name: data.name,
		is_individual: String(data.is_individual),
		active: 1,
	};
	if (data.address) body.address = data.address;
	if (data.address_street) body.address_street = data.address_street;
	if (data.address_city) body.address_city = data.address_city;
	if (data.address_state) body.address_state = data.address_state;
	if (data.address_postcode) body.address_postcode = data.address_postcode;
	if (data.address_country) body.address_country = data.address_country;

	return upsertRecord(context, 'company', uuid, body, itemIndex);
}

/**
 * Create a company contact in ServiceM8
 */
export async function createCompanyContact(
	context: IExecuteFunctions,
	uuid: string,
	data: {
		company_uuid: string;
		first: string;
		last: string;
		email?: string;
		phone?: string;
		mobile?: string;
		type?: string;
	},
	itemIndex?: number,
): Promise<string> {
	return upsertRecord(
		context,
		'companycontact',
		uuid,
		{ ...stripEmpty(data), active: 1, type: data.type || 'BILLING' },
		itemIndex,
	);
}

/**
 * Create a job in ServiceM8. Category, queue and badges are set in the same
 * call so the job is never left half-configured.
 */
export async function createJob(
	context: IExecuteFunctions,
	uuid: string,
	data: {
		company_uuid: string;
		status: string;
		job_address?: string;
		billing_address?: string;
		job_description?: string;
		category_uuid?: string;
		queue_uuid?: string;
		badges?: string;
	},
	itemIndex?: number,
): Promise<{ uuid: string }> {
	const jobUuid = await upsertRecord(
		context,
		'job',
		uuid,
		{ ...stripEmpty(data), active: 1 },
		itemIndex,
	);
	return { uuid: jobUuid };
}

/**
 * Create a job contact in ServiceM8
 */
export async function createJobContact(
	context: IExecuteFunctions,
	uuid: string,
	data: {
		job_uuid: string;
		first: string;
		last: string;
		email?: string;
		phone?: string;
		mobile?: string;
	},
	itemIndex?: number,
): Promise<string> {
	return upsertRecord(
		context,
		'jobcontact',
		uuid,
		{ ...stripEmpty(data), active: 1, type: 'JOB' },
		itemIndex,
	);
}

function stripEmpty<T extends Record<string, unknown>>(data: T): Partial<T> {
	const out: Partial<T> = {};
	for (const [k, v] of Object.entries(data)) {
		if (v === undefined || v === null || v === '') continue;
		(out as Record<string, unknown>)[k] = v;
	}
	// Names may legitimately be empty strings; keep them so ServiceM8 gets the field.
	for (const k of ['first', 'last']) {
		if (k in data && !(k in out)) (out as Record<string, unknown>)[k] = '';
	}
	return out;
}

/**
 * Update a job. Updates are idempotent, so they are retried.
 */
export async function updateJob(
	context: IExecuteFunctions,
	jobUuid: string,
	data: Record<string, unknown>,
	itemIndex?: number,
): Promise<void> {
	await serviceM8Request(context, {
		method: 'POST',
		endpoint: `/api_1.0/job/${jobUuid}.json`,
		body: data,
		retry: 'safe',
		itemIndex,
	});
}

/**
 * Send SMS notification via ServiceM8
 */
export async function sendSms(
	context: IExecuteFunctions,
	to: string,
	message: string,
	jobUuid?: string,
): Promise<void> {
	const body: Record<string, string> = { to, message };
	if (jobUuid) body.regardingJobUUID = jobUuid;

	await serviceM8Request(context, {
		method: 'POST',
		endpoint: '/platform_service_sms',
		body,
		retry: 'rejectedOnly',
	});
}

export interface EmailAttachment {
	uuid: string;
	fileName: string;
}

export interface SendEmailOptions {
	to: string;
	subject: string;
	htmlBody?: string;
	textBody?: string;
	jobUuid?: string;
	attachmentUuids?: string[];
}

/**
 * Send email notification via ServiceM8
 */
export async function sendEmail(
	context: IExecuteFunctions,
	options: SendEmailOptions,
): Promise<void> {
	const body: Record<string, unknown> = {
		to: options.to,
		subject: options.subject,
	};
	if (options.htmlBody) {
		body.htmlBody = options.htmlBody;
	} else if (options.textBody) {
		body.textBody = options.textBody;
	}
	if (options.jobUuid) body.regardingJobUUID = options.jobUuid;
	if (options.attachmentUuids && options.attachmentUuids.length > 0) {
		body.attachments = options.attachmentUuids;
	}

	await serviceM8Request(context, {
		method: 'POST',
		endpoint: '/platform_service_email',
		body,
		retry: 'rejectedOnly',
	});
}

/**
 * Delete a job contact
 */
export async function deleteJobContact(
	context: IExecuteFunctions,
	contactUuid: string,
): Promise<void> {
	await serviceM8Request(context, {
		method: 'DELETE',
		endpoint: `/api_1.0/jobcontact/${contactUuid}.json`,
		retry: 'safe',
	});
}

/**
 * Get job details
 */
export async function getJob(
	context: IExecuteFunctions,
	jobUuid: string,
): Promise<Record<string, unknown>> {
	const response = await serviceM8Request(context, {
		method: 'GET',
		endpoint: `/api_1.0/job/${jobUuid}.json`,
	});
	return response as Record<string, unknown>;
}

/**
 * Create (or update) a job note with a known uuid.
 */
export async function createJobNote(
	context: IExecuteFunctions,
	uuid: string,
	jobUuid: string,
	note: string,
): Promise<string> {
	return upsertRecord(context, 'note', uuid, {
		related_object: 'job',
		related_object_uuid: jobUuid,
		note,
		active: 1,
	});
}

/**
 * Upload binary content to an attachment record (multipart/form-data).
 * Re-uploading to the same attachment uuid replaces the file, so this is retried.
 */
export async function uploadAttachmentBinary(
	context: IExecuteFunctions,
	attachmentUuid: string,
	buffer: Buffer,
	fileName: string,
	mimeType: string,
): Promise<void> {
	const boundary = '----n8nFormBoundary' + Date.now().toString(16);
	const safeName = fileName.replace(/"/g, "'").replace(/[\r\n]/g, ' ');
	const formBody = Buffer.concat([
		Buffer.from(`--${boundary}\r\n`),
		Buffer.from(`Content-Disposition: form-data; name="file"; filename="${safeName}"\r\n`),
		Buffer.from(`Content-Type: ${mimeType}\r\n\r\n`),
		buffer,
		Buffer.from('\r\n'),
		Buffer.from(`--${boundary}--\r\n`),
	]);

	const endpoint = `/api_1.0/Attachment/${attachmentUuid}.file`;
	for (let attempt = 1; ; attempt++) {
		try {
			await context.helpers.httpRequestWithAuthentication.call(context, 'serviceM8Api', {
				method: 'POST',
				url: `${BASE_URL}${endpoint}`,
				headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
				body: formBody,
			});
			return;
		} catch (error) {
			const parsed = parseHttpError(error);
			if (attempt < MAX_ATTEMPTS && isRetryable(parsed, 'safe')) {
				await sleep(Math.min(parsed.retryAfterMs ?? 1000 * 2 ** (attempt - 1), 30000));
				continue;
			}
			throw toServiceM8Error(context, error, parsed, 'POST', endpoint);
		}
	}
}
