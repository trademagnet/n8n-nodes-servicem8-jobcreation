/**
 * Job Creation Operations
 * Create job and job contact (idempotent uuids), clean up empty contacts
 */

import type { IExecuteFunctions } from 'n8n-workflow';
import type { ServiceM8Contact } from '../../types';
import {
	createJob,
	createJobContact,
	deleteJobContact,
	serviceM8Request,
	parseArrayResponse,
} from '../../helpers/api';

export interface JobCreateInput {
	clientUuid: string;
	jobStatus: string;
	jobAddress: string;
	clientAddress: string;
	jobDetails: string;
	categoryUuid?: string;
	queueUuid?: string;
	badgeUuids?: string[];
}

export interface JobContactInput {
	jobUuid: string;
	firstName: string;
	lastName: string;
	email?: string;
	phone?: string | null;
	mobile?: string | null;
}

export interface JobCreateResult {
	jobUuid: string;
}

/**
 * Create a new job (category, queue and badges included in the same call)
 */
export async function createNewJob(
	context: IExecuteFunctions,
	input: JobCreateInput,
	jobUuid: string,
	itemIndex?: number,
): Promise<JobCreateResult> {
	const jobResult = await createJob(
		context,
		jobUuid,
		{
			company_uuid: input.clientUuid,
			status: input.jobStatus,
			job_address: input.jobAddress,
			billing_address: input.clientAddress,
			job_description: input.jobDetails,
			category_uuid: input.categoryUuid,
			queue_uuid: input.queueUuid,
			badges: input.badgeUuids && input.badgeUuids.length > 0 ? JSON.stringify(input.badgeUuids) : undefined,
		},
		itemIndex,
	);
	return { jobUuid: jobResult.uuid };
}

/**
 * Create a job contact
 */
export async function createNewJobContact(
	context: IExecuteFunctions,
	input: JobContactInput,
	jobContactUuid: string,
	itemIndex?: number,
): Promise<string> {
	return createJobContact(
		context,
		jobContactUuid,
		{
			job_uuid: input.jobUuid,
			first: input.firstName,
			last: input.lastName,
			email: input.email || undefined,
			phone: input.phone || undefined,
			mobile: input.mobile || undefined,
		},
		itemIndex,
	);
}

/**
 * Clean up empty auto-created job contacts
 * ServiceM8 sometimes auto-creates empty contacts when creating a job
 */
export async function cleanupEmptyJobContacts(
	context: IExecuteFunctions,
	jobUuid: string,
	keepUuid?: string,
): Promise<number> {
	const jobContactsResponse = await serviceM8Request(context, {
		method: 'GET',
		endpoint: '/api_1.0/jobcontact.json',
		query: { $filter: `job_uuid eq '${jobUuid}'` },
	});

	const jobContacts = parseArrayResponse<ServiceM8Contact>(jobContactsResponse);
	let deletedCount = 0;

	for (const contact of jobContacts) {
		if (contact.uuid === keepUuid) continue;
		if (!contact.email && !contact.phone && !contact.mobile && !contact.first && !contact.last) {
			await deleteJobContact(context, contact.uuid);
			deletedCount++;
		}
	}

	return deletedCount;
}

/**
 * Create a complete job with contact and cleanup
 */
export async function createJobWithContact(
	context: IExecuteFunctions,
	jobInput: JobCreateInput,
	contactInput: Omit<JobContactInput, 'jobUuid'>,
	uuids: { job: string; jobContact: string },
	itemIndex?: number,
): Promise<{ jobUuid: string; jobContactUuid: string }> {
	const { jobUuid } = await createNewJob(context, jobInput, uuids.job, itemIndex);
	const jobContactUuid = await createNewJobContact(
		context,
		{ ...contactInput, jobUuid },
		uuids.jobContact,
		itemIndex,
	);
	return { jobUuid, jobContactUuid };
}
