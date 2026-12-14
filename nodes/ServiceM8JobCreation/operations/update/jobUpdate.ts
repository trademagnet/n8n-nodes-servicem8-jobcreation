/**
 * Job Update Orchestrator
 * Coordinates all operations for updating an existing ServiceM8 job.
 *
 * Field updates are idempotent and notes/attachments use uuids derived from
 * the request, so a retried or repeated update does not add duplicate notes.
 */

import type { IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import type { ServiceM8Job, JobUpdateResult, CreatedRecordsUpdate } from '../../types';
import { createEmptyCreatedRecordsUpdate } from '../../types';
import {
	serviceM8Request,
	parseArrayResponse,
	escapeOData,
	getRecordOrNull,
	updateJob,
	upsertRecord,
} from '../../helpers/api';
import { getIdempotencyScope, type DuplicateProtection } from '../../helpers/idempotency';
import { isUuid } from '../../helpers/references';
import { resolveJobReferences, parseJobBadges, verifyJobReferences } from '../shared/jobReferences';
import { uploadAttachments, type AttachmentMode } from '../shared/attachmentsUpload';
import { normalizeJobStatus, truncateUtf8, MAX_DESCRIPTION_BYTES } from '../create/inputProcessor';

type JobRecord = ServiceM8Job & { badges?: string };

async function lookupJobByNumber(context: IExecuteFunctions, jobNumber: string): Promise<JobRecord | null> {
	const response = await serviceM8Request(context, {
		method: 'GET',
		endpoint: '/api_1.0/job.json',
		query: { $filter: `active eq 1 and generated_job_id eq '${escapeOData(jobNumber)}'` },
	});
	const jobs = parseArrayResponse<JobRecord>(response);
	return jobs[0] ?? null;
}

/**
 * Find the job from a uuid, "1234", "#1234" or "J1234"-style reference.
 */
async function findJob(context: IExecuteFunctions, reference: string): Promise<JobRecord | null> {
	const ref = reference.trim().replace(/^#/, '');
	if (!ref) return null;
	if (isUuid(ref)) {
		const job = await getRecordOrNull<JobRecord>(context, 'job', ref);
		return job && Number(job.active) === 1 ? job : null;
	}
	const exact = await lookupJobByNumber(context, ref);
	if (exact) return exact;
	const digits = ref.replace(/^[A-Za-z]+-?/, '');
	return digits && digits !== ref ? lookupJobByNumber(context, digits) : null;
}

function buildUpdateReportNote(input: {
	jobNumber: string;
	fieldsUpdated: string[];
	badgesAssigned: string[];
	badgesMissing: string[];
	attachmentsUploaded: string[];
	attachmentsFailed: string[];
	noteAdded: boolean;
	warnings: string[];
}): string {
	const lines: string[] = [];
	lines.push('📝 JOB UPDATE REPORT');
	lines.push('─'.repeat(30));
	lines.push(`Job #${input.jobNumber}`);
	lines.push('');
	if (input.fieldsUpdated.length > 0) lines.push(`✅ Fields updated: ${input.fieldsUpdated.join(', ')}`);
	if (input.badgesAssigned.length > 0) lines.push(`✅ Badges added: ${input.badgesAssigned.join(', ')}`);
	if (input.badgesMissing.length > 0) lines.push(`⚠️ Badges not found: ${input.badgesMissing.join(', ')}`);
	if (input.attachmentsUploaded.length > 0) lines.push(`✅ Attachments: ${input.attachmentsUploaded.join(', ')}`);
	if (input.attachmentsFailed.length > 0) lines.push(`⚠️ Attachments failed: ${input.attachmentsFailed.join(', ')}`);
	if (input.noteAdded) lines.push('✅ Custom note added');
	for (const w of input.warnings) lines.push(`⚠️ ${w}`);
	lines.push('');
	lines.push('─'.repeat(30));
	lines.push('n8n ServiceM8 Smart Job Creator');
	lines.push('Updated by Trade Magnet🧲');
	lines.push('www.trademagnet.com.au');
	return lines.join('\n');
}

/**
 * Execute job update for a single item
 */
export async function executeJobUpdate(
	context: IExecuteFunctions,
	itemIndex: number,
): Promise<JobUpdateResult> {
	const warnings: string[] = [];
	const partialFailures: string[] = [];
	const get = <T>(name: string, fallback: T): T => context.getNodeParameter(name, itemIndex, fallback) as T;

	// 1. Find the job
	const jobSelectionMode = get('jobSelectionMode', 'dropdown');
	const reference = String(
		jobSelectionMode === 'dropdown' ? get<unknown>('jobUuid', '') : get<unknown>('jobNumber', ''),
	).trim();
	if (!reference) {
		throw new NodeOperationError(context.getNode(), 'No job given to update', {
			itemIndex,
			description:
				jobSelectionMode === 'dropdown'
					? 'Select a job from the dropdown.'
					: 'Enter a job number (e.g. 1234 or #1234) or a job uuid.',
		});
	}
	const job = await findJob(context, reference);
	if (!job) {
		throw new NodeOperationError(context.getNode(), `Job "${reference}" not found in ServiceM8`, {
			itemIndex,
			description: 'Check the job number or uuid. Deleted jobs cannot be updated.',
		});
	}
	const jobUuid = job.uuid;
	const jobNumber = String(job.generated_job_id ?? '');

	// 2. Gather the requested changes
	const rawFields = get<Record<string, unknown>>('updateFields', {});
	const fields: Record<string, unknown> = {};

	if (rawFields.status !== undefined && String(rawFields.status).trim() !== '') {
		const status = normalizeJobStatus(rawFields.status);
		if (!status) {
			throw new NodeOperationError(context.getNode(), `Job Status "${String(rawFields.status)}" is not a ServiceM8 status`, {
				itemIndex,
				description: 'Use one of: Quote, Work Order, Completed, Unsuccessful (any case). The job was not changed.',
			});
		}
		fields.status = status;
	}
	if (typeof rawFields.job_description === 'string') {
		const trimmed = truncateUtf8(rawFields.job_description, MAX_DESCRIPTION_BYTES);
		if (trimmed !== rawFields.job_description) {
			warnings.push(`Job Description trimmed to ServiceM8's ${MAX_DESCRIPTION_BYTES}-byte limit`);
		}
		fields.job_description = trimmed;
	}
	if (typeof rawFields.job_address === 'string') fields.job_address = rawFields.job_address;

	const enableBadges = get('updateEnableBadges', false);
	const refs = await resolveJobReferences(context, {
		enableCategory: rawFields.category_uuid !== undefined,
		categoryInput: rawFields.category_uuid,
		enableQueue: rawFields.queue_uuid !== undefined,
		queueInput: rawFields.queue_uuid,
		enableBadges,
		badgesInput: enableBadges ? get<unknown>('updateBadges', []) : [],
	});
	warnings.push(...refs.warnings);
	if (refs.categoryUuid) fields.category_uuid = refs.categoryUuid;
	if (refs.queueUuid) fields.queue_uuid = refs.queueUuid;

	// Badges are added to the ones already on the job, not swapped for them.
	const badgesAssigned: string[] = [];
	if (refs.badges.length > 0) {
		const current = parseJobBadges(job.badges);
		const merged = [...current];
		for (const b of refs.badges) {
			if (!merged.includes(b.uuid)) merged.push(b.uuid);
			badgesAssigned.push(b.name);
		}
		if (merged.length !== current.length) fields.badges = JSON.stringify(merged);
	}

	// 3. Apply all field changes in one call (safe to repeat).
	const fieldsUpdated = Object.keys(fields);
	if (fieldsUpdated.length > 0) {
		await updateJob(context, jobUuid, fields, itemIndex);
		if (refs.queueUuid || refs.categoryUuid || refs.badges.length > 0) {
			try {
				const saved = await getRecordOrNull<Record<string, unknown>>(context, 'job', jobUuid);
				const before = refs.badges.map((b) => b.name);
				verifyJobReferences(saved, refs, warnings);
				badgesAssigned.splice(0, badgesAssigned.length, ...before.filter((n) => refs.badges.some((b) => b.name === n)));
			} catch (error) {
				partialFailures.push(`verifyJob: ${(error as Error).message}`);
			}
		}
	}

	// Duplicate protection for the notes and attachments this update adds.
	const additionalOptions = get<{
		returnHeaders?: boolean;
		duplicateProtection?: DuplicateProtection;
		idempotencyKey?: string;
	}>('updateAdditionalOptions', {});
	const noteContent = get('updateEnableNote', false) ? String(get<unknown>('updateNoteContent', '') ?? '') : '';
	const scope = getIdempotencyScope(
		context,
		itemIndex,
		'update',
		additionalOptions.duplicateProtection ?? (additionalOptions.idempotencyKey ? 'custom' : 'input'),
		{ jobUuid, fields: rawFields, badges: enableBadges ? get<unknown>('updateBadges', []) : null, noteContent },
		String(additionalOptions.idempotencyKey ?? ''),
	);

	// 4. Attachments (never throws)
	let attachmentsUploaded: string[] = [];
	let attachmentsFailed: string[] = [];
	let attachmentUuids: string[] = [];
	if (get('updateEnableAttachments', false)) {
		const attachmentMode = get<AttachmentMode>('updateAttachmentMode', 'allBinary');
		try {
			const r = await uploadAttachments(
				context,
				itemIndex,
				jobUuid,
				{
					enableAttachments: true,
					attachmentMode,
					attachmentUrlList: attachmentMode === 'urlList' ? get<unknown>('updateAttachmentUrlList', '') : '',
					attachmentsInput: {},
				},
				(key) => scope.uuid(key),
			);
			attachmentsUploaded = r.attachmentsUploaded;
			attachmentsFailed = r.attachmentsFailed;
			attachmentUuids = r.attachmentUuids;
			partialFailures.push(...r.attachmentsFailed.map((f) => `uploadAttachments: ${f}`));
		} catch (error) {
			partialFailures.push(`uploadAttachments: ${(error as Error).message}`);
		}
	}

	// 5. Notes (never throw)
	let noteAdded = false;
	let customNoteUuid = '';
	if (noteContent.trim()) {
		try {
			customNoteUuid = await upsertRecord(context, 'note', scope.uuid('note:custom'), {
				related_object: 'job',
				related_object_uuid: jobUuid,
				note: noteContent,
				active: 1,
			});
			noteAdded = true;
		} catch (error) {
			partialFailures.push(`addNote: ${(error as Error).message}`);
		}
	}

	let systemNoteUuid = '';
	try {
		systemNoteUuid = await upsertRecord(context, 'note', scope.uuid('note:system'), {
			related_object: 'job',
			related_object_uuid: jobUuid,
			note: buildUpdateReportNote({
				jobNumber,
				fieldsUpdated,
				badgesAssigned,
				badgesMissing: refs.badgesMissing,
				attachmentsUploaded,
				attachmentsFailed,
				noteAdded,
				warnings,
			}),
			active: 1,
		});
	} catch (error) {
		partialFailures.push(`systemNote: ${(error as Error).message}`);
	}

	let createdRecords: CreatedRecordsUpdate = createEmptyCreatedRecordsUpdate();
	if (additionalOptions.returnHeaders) {
		createdRecords = { systemNoteUuid, customNoteUuid, attachmentUuids };
	}

	return {
		success: true,
		error: null,
		jobUuid,
		jobNumber,
		fieldsUpdated,
		badgesAssigned,
		badgesMissing: refs.badgesMissing,
		attachmentsUploaded,
		attachmentsFailed,
		noteAdded,
		createdRecords,
		categoryName: refs.categoryName,
		queueName: refs.queueName,
		partialFailures,
		warnings,
	};
}
