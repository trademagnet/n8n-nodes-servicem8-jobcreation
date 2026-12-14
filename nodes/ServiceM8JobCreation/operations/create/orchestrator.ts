/**
 * Job Creation Orchestrator
 *
 * Why retries are safe:
 * n8n's Retry on Fail re-runs the node for EVERY input item, not just the one
 * that failed. Every record this orchestrator creates therefore uses a uuid
 * derived from the item's idempotency scope (see helpers/idempotency). On a
 * repeat run the job uuid is checked first:
 *  - job exists and the system note exists -> the item already finished; the
 *    existing job is returned and nothing is created or sent again.
 *  - job exists but no system note -> an earlier attempt stopped part-way; the
 *    remaining steps are completed against the same job.
 *  - no job -> normal creation.
 */

import type { IExecuteFunctions } from 'n8n-workflow';
import type { CreatedRecords, ExecutionResult, ExecutionSummary, ServiceM8Job } from '../../types';
import { createEmptyCreatedRecords, createEmptyDebug, createEmptySummary } from '../../types';
import { getRecordOrNull } from '../../helpers/api';
import { getIdempotencyScope, type IdempotencyScope } from '../../helpers/idempotency';

import { processInput, type ProcessedInput } from './inputProcessor';
import { lookupContact } from './contactLookup';
import { lookupClients, findMatchingClientAndDetermineAction, type ActionResult } from './clientLookup';
import { createClientIfNeeded, createCompanyContactIfNeeded } from './clientCreate';
import { cleanupEmptyJobContacts, createJobWithContact } from './jobCreate';
import { sendNotifications } from './notifications';
import { resolveJobReferences, verifyJobReferences, type JobReferences } from '../shared/jobReferences';
import { uploadAttachments } from '../shared/attachmentsUpload';
import { createNotes } from '../shared/notesCreate';

type JobRecord = ServiceM8Job & { edit_date?: string };

/**
 * Find the job for this scope. If the job was deleted in ServiceM8 since it
 * was created, move to a fresh scope rather than bringing the deleted job back.
 */
async function findExistingJob(
	context: IExecuteFunctions,
	scope: IdempotencyScope,
): Promise<{ scope: IdempotencyScope; job: JobRecord | null }> {
	let current = scope;
	for (let i = 1; i <= 10; i++) {
		const job = await getRecordOrNull<JobRecord>(context, 'job', current.uuid('job'));
		if (!job || Number(job.active) === 1) return { scope: current, job };
		current = current.fork(`deleted-${i}`);
	}
	return { scope: current, job: null };
}

function fingerprintOf(input: ProcessedInput): Record<string, unknown> {
	return {
		...input.fingerprintSource,
		category: input.enableCategory ? input.categoryInput : null,
		badges: input.enableBadges ? input.badgesInput : null,
		queue: input.enableQueue ? input.queueInput : null,
	};
}

/**
 * Execute job creation for a single item
 */
export async function executeJobCreation(
	context: IExecuteFunctions,
	itemIndex: number,
): Promise<ExecutionResult> {
	const startTime = Date.now();

	// 1. Read and tidy the input. Throws only for input ServiceM8 would reject.
	const input = processInput(context, itemIndex);
	const warnings = [...input.warnings];

	// 2. Has this exact request been seen before?
	const found = await findExistingJob(
		context,
		getIdempotencyScope(
			context,
			itemIndex,
			'create',
			input.duplicateProtection,
			fingerprintOf(input),
			input.idempotencyKey,
		),
	);
	const scope = found.scope;
	const existingJob = found.job;

	if (existingJob) {
		const systemNote = await getRecordOrNull<{ active?: number }>(context, 'note', scope.uuid('note:system'));
		if (systemNote && Number(systemNote.active ?? 1) === 1) {
			return alreadyProcessedResult(existingJob, input, scope, warnings, startTime);
		}
	}

	// 3. Resolve category / badges / queue before anything is created, so they
	//    go onto the job in the same call.
	const refs = await resolveJobReferences(context, input);
	warnings.push(...refs.warnings);

	// 4. Work out the client and contact.
	const identifiers = {
		email: input.email || null,
		mobile: input.mobile,
		phone: input.phone,
	};

	let clientUuid: string;
	let clientCreated = false;
	let contactCreated = false;
	let companyContactUuid = '';
	let actionResult: ActionResult;

	if (existingJob) {
		// Resuming: the job already points at its client.
		clientUuid = existingJob.company_uuid;
		actionResult = {
			action: 'create_job_only',
			reason: 'Resumed an earlier attempt that created this job but did not finish',
			needsClient: false,
			needsContact: false,
			needsNameSuffix: false,
			clientUuid,
			matchType: { name: 'none', address: 'none' },
			matchReason: 'resumed earlier attempt',
			clientsChecked: 0,
		};
	} else {
		const { existingContact, allMatchingContacts } = await lookupContact(context, identifiers);
		const allClients = await lookupClients(context);

		// A client created by an earlier attempt of this same request always wins.
		const ownClient = allClients.find((c) => c.uuid === scope.uuid('client'));
		actionResult = ownClient
			? {
					action: 'create_contact_and_job',
					reason: 'Reused the client created by an earlier attempt of this request',
					needsClient: false,
					needsContact: true,
					needsNameSuffix: false,
					clientUuid: ownClient.uuid,
					matchType: { name: 'exact', address: 'none' },
					matchReason: `earlier attempt created "${ownClient.name}"`,
					clientsChecked: allClients.length,
			  }
			: findMatchingClientAndDetermineAction(
					input.clientName,
					allClients,
					input.isBusiness,
					input.kind,
					existingContact,
					allMatchingContacts,
			  );

		const clientResult = await createClientIfNeeded(
			context,
			actionResult.needsClient,
			actionResult.clientUuid,
			{
				clientName: input.clientName,
				isIndividual: input.isIndividual,
				clientAddress: input.clientAddress,
				clientAddressParts: input.clientAddressParts,
			},
			actionResult.needsNameSuffix,
			allClients,
			input.kind === 'person' ? allMatchingContacts : [],
			scope.uuid('client'),
			itemIndex,
		);
		clientUuid = clientResult.clientUuid;
		clientCreated = clientResult.clientCreated;

		const contactResult = await createCompanyContactIfNeeded(
			context,
			actionResult.needsContact,
			clientUuid,
			identifiers,
			{
				companyUuid: clientUuid,
				firstName: input.firstName,
				lastName: input.lastName,
				email: input.email || undefined,
				phone: input.phone,
				mobile: input.mobile,
			},
			scope.uuid('companyContact'),
			itemIndex,
		);
		contactCreated = contactResult.contactCreated;
		companyContactUuid = contactResult.contactUuid ?? '';
	}

	// 5. Create (or finish) the job and its contact. Same uuids every attempt.
	const { jobUuid, jobContactUuid } = await createJobWithContact(
		context,
		{
			clientUuid,
			jobStatus: input.jobStatus,
			jobAddress: input.jobAddress,
			clientAddress: input.clientAddress,
			jobDetails: input.jobDetails,
			categoryUuid: refs.categoryUuid,
			queueUuid: refs.queueUuid,
			badgeUuids: refs.badges.map((b) => b.uuid),
		},
		{
			firstName: input.firstName,
			lastName: input.lastName,
			email: input.email || undefined,
			phone: input.phone,
			mobile: input.mobile,
		},
		{ job: scope.uuid('job'), jobContact: scope.uuid('jobContact') },
		itemIndex,
	);

	// From here the job exists. Nothing below throws: failures are reported in
	// partialFailures so a retry is never needed for them.
	const partialFailures: string[] = [];
	const runStep = async <T>(label: string, fallback: T, fn: () => Promise<T>): Promise<T> => {
		try {
			return await fn();
		} catch (err) {
			partialFailures.push(`${label}: ${(err as Error).message}`);
			return fallback;
		}
	};

	await runStep('cleanupEmptyJobContacts', 0, () => cleanupEmptyJobContacts(context, jobUuid, jobContactUuid));

	const jobRecord = await runStep('fetchJob', null as JobRecord | null, () =>
		getRecordOrNull<JobRecord>(context, 'job', jobUuid),
	);
	const jobNumber = String(jobRecord?.generated_job_id ?? existingJob?.generated_job_id ?? '');
	verifyJobReferences(jobRecord as unknown as Record<string, unknown> | null, refs, warnings);

	// 6. Attachments (before notifications so they can be attached to emails)
	const attachmentsResult = await runStep(
		'uploadAttachments',
		{ attachmentUuids: [] as string[], attachmentsUploaded: [] as string[], attachmentsFailed: [] as string[] },
		() =>
			uploadAttachments(
				context,
				itemIndex,
				jobUuid,
				{
					enableAttachments: input.enableAttachments,
					attachmentMode: input.attachmentMode,
					attachmentUrlList: input.attachmentUrlList,
					attachmentsInput: input.attachmentsInput,
				},
				(key) => scope.uuid(key),
			),
	);
	if (attachmentsResult.attachmentsFailed.length > 0) {
		partialFailures.push(...attachmentsResult.attachmentsFailed.map((f) => `uploadAttachments: ${f}`));
	}

	// 7. Notifications
	const notificationsResult = await runStep(
		'sendNotifications',
		{ emailsSent: 0, smsSent: 0, failed: [] as string[] },
		() =>
			sendNotifications(context, {
				jobUuid,
				jobNumber,
				enableNotifications: input.enableNotifications,
				notificationRecipientsInput: input.notificationRecipientsInput,
				clientName: input.clientName,
				jobAddress: input.jobAddress,
				jobDetails: input.jobDetails,
				attachmentUuids: attachmentsResult.attachmentUuids,
			}),
	);
	partialFailures.push(...notificationsResult.failed.map((f) => `sendNotifications: ${f}`));

	// 8. Notes. The system note is written last and marks the item as finished.
	const notesResult = await runStep(
		'createNotes',
		{ systemNoteAdded: false, customNoteAdded: false, systemNoteUuid: '', customNoteUuid: '' },
		() =>
			createNotes(
				context,
				jobUuid,
				{
					jobUuid,
					clientCreated,
					contactCreated,
					matchReason: actionResult.matchReason,
					enableCategory: input.enableCategory,
					categoryAssigned: !!refs.categoryUuid,
					categoryName: refs.categoryName,
					categoryMissing: refs.categoryMissing,
					enableBadges: input.enableBadges,
					badgesAssigned: refs.badges.map((b) => b.name),
					badgesMissing: refs.badgesMissing,
					enableQueue: input.enableQueue,
					queueAssigned: !!refs.queueUuid,
					queueName: refs.queueName,
					queueMissing: refs.queueMissing,
					enableNotifications: input.enableNotifications,
					emailsSent: notificationsResult.emailsSent,
					smsSent: notificationsResult.smsSent,
					enableAttachments: input.enableAttachments,
					attachmentsUploaded: attachmentsResult.attachmentsUploaded,
					attachmentsFailed: attachmentsResult.attachmentsFailed,
					warnings,
				},
				input.enableCustomNote,
				input.customNoteContent,
				{ system: scope.uuid('note:system'), custom: scope.uuid('note:custom') },
			),
	);

	let createdRecords: CreatedRecords = createEmptyCreatedRecords();
	if (input.returnHeaders) {
		createdRecords = {
			clientUuid,
			companyContactUuid,
			jobUuid,
			jobContactUuid,
			systemNoteUuid: notesResult.systemNoteUuid,
			customNoteUuid: notesResult.customNoteUuid,
			attachmentUuids: attachmentsResult.attachmentUuids,
		};
	}

	const summary: ExecutionSummary = {
		clientCreated,
		contactCreated,
		...referencesSummary(refs),
		notificationsSent: {
			email: notificationsResult.emailsSent,
			sms: notificationsResult.smsSent,
		},
		attachmentsUploaded: attachmentsResult.attachmentsUploaded,
		attachmentsFailed: attachmentsResult.attachmentsFailed,
		noteAdded: notesResult.systemNoteAdded,
		customNoteAdded: notesResult.customNoteAdded,
	};

	return {
		success: true,
		error: null,
		jobUuid,
		jobNumber,
		clientUuid,
		action: existingJob ? 'resumed' : actionResult.action,
		summary,
		debug: {
			classification: input.kind,
			contactLookupField: input.contactLookupField ?? '',
			matchType: actionResult.matchType,
			reason: actionResult.reason,
			clientsChecked: actionResult.clientsChecked,
			executionTimeMs: Date.now() - startTime,
			duplicateProtection: scope.mode,
			clientAddressParts: input.clientAddressParts,
			clientAddress: input.clientAddress,
		},
		createdRecords,
		partialFailures,
		warnings,
		alreadyProcessed: false,
		resumed: !!existingJob,
	};
}

function referencesSummary(refs: JobReferences) {
	return {
		categoryAssigned: !!refs.categoryUuid,
		categoryName: refs.categoryName,
		categoryMissing: refs.categoryMissing,
		badgesAssigned: refs.badges.map((b) => b.name),
		badgesMissing: refs.badgesMissing,
		queueAssigned: !!refs.queueUuid,
		queueName: refs.queueName,
		queueMissing: refs.queueMissing,
	};
}

function alreadyProcessedResult(
	job: JobRecord,
	input: ProcessedInput,
	scope: IdempotencyScope,
	warnings: string[],
	startTime: number,
): ExecutionResult {
	const createdRecords = createEmptyCreatedRecords();
	if (input.returnHeaders) {
		createdRecords.jobUuid = job.uuid;
		createdRecords.clientUuid = job.company_uuid;
		createdRecords.systemNoteUuid = scope.uuid('note:system');
	}
	return {
		success: true,
		error: null,
		jobUuid: job.uuid,
		jobNumber: String(job.generated_job_id ?? ''),
		clientUuid: job.company_uuid,
		action: 'already_processed',
		summary: createEmptySummary(),
		debug: {
			...createEmptyDebug(),
			classification: input.kind,
			reason: 'This request was already completed earlier; returned the existing job without changes',
			executionTimeMs: Date.now() - startTime,
			duplicateProtection: scope.mode,
		},
		createdRecords,
		partialFailures: [],
		warnings,
		alreadyProcessed: true,
		resumed: false,
	};
}
