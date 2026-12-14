/**
 * Execution Result Types
 * Fixed schemas - all fields always present
 */

// ============= Created Records (Headers) =============

export interface CreatedRecords {
	clientUuid: string;
	companyContactUuid: string;
	jobUuid: string;
	jobContactUuid: string;
	systemNoteUuid: string;
	customNoteUuid: string;
	attachmentUuids: string[];
}

export interface CreatedRecordsUpdate {
	systemNoteUuid: string;
	customNoteUuid: string;
	attachmentUuids: string[];
}

// ============= Create Job Results =============

export interface ExecutionSummary {
	clientCreated: boolean;
	contactCreated: boolean;
	categoryAssigned: boolean;
	categoryName: string;
	categoryMissing: string;
	badgesAssigned: string[];
	badgesMissing: string[];
	queueAssigned: boolean;
	queueName: string;
	queueMissing: string;
	notificationsSent: {
		email: number;
		sms: number;
	};
	attachmentsUploaded: string[];
	attachmentsFailed: string[];
	noteAdded: boolean;
	customNoteAdded: boolean;
}

export interface ExecutionDebug {
	classification: string;
	contactLookupField: string;
	matchType: {
		name: string;
		address: string;
	};
	reason: string;
	clientsChecked: number;
	executionTimeMs: number;
	/** How duplicate protection was keyed for this item: input, execution, custom or off. */
	duplicateProtection?: string;
	// Debug: address data received
	clientAddressParts?: {
		street: string;
		city: string;
		state: string;
		postcode: string;
		country: string;
	};
	clientAddress?: string;
}

export interface ExecutionResult {
	success: boolean;
	/**
	 * null on success. Must not be an empty string: n8n's Retry on Fail treats
	 * any non-null `error` on the first output item as a failure and runs the
	 * node again, which is what used to create duplicate jobs.
	 */
	error: string | null;
	jobUuid: string;
	jobNumber: string;
	clientUuid: string;
	action: string;
	summary: ExecutionSummary;
	debug: ExecutionDebug;
	createdRecords: CreatedRecords;
	partialFailures: string[];
	/** Input the node tidied up or ignored (bad email, unknown badge name...). */
	warnings: string[];
	/** True when this exact request was already completed earlier: the existing job is returned and nothing is re-sent. */
	alreadyProcessed: boolean;
	/** True when an earlier attempt was interrupted and this run finished it off instead of starting again. */
	resumed: boolean;
}

// ============= Update Job Results =============

export interface JobUpdateResult {
	success: boolean;
	/**
	 * null on success. Must not be an empty string: n8n's Retry on Fail treats
	 * any non-null `error` on the first output item as a failure and runs the
	 * node again, which is what used to create duplicate jobs.
	 */
	error: string | null;
	jobUuid: string;
	jobNumber: string;
	fieldsUpdated: string[];
	badgesAssigned: string[];
	badgesMissing: string[];
	attachmentsUploaded: string[];
	attachmentsFailed: string[];
	noteAdded: boolean;
	createdRecords: CreatedRecordsUpdate;
	categoryName: string;
	queueName: string;
	partialFailures: string[];
	warnings: string[];
}

// ============= Default/Empty Result Factories =============

export function createEmptyCreatedRecords(): CreatedRecords {
	return {
		clientUuid: '',
		companyContactUuid: '',
		jobUuid: '',
		jobContactUuid: '',
		systemNoteUuid: '',
		customNoteUuid: '',
		attachmentUuids: [],
	};
}

export function createEmptyCreatedRecordsUpdate(): CreatedRecordsUpdate {
	return {
		systemNoteUuid: '',
		customNoteUuid: '',
		attachmentUuids: [],
	};
}

export function createEmptySummary(): ExecutionSummary {
	return {
		clientCreated: false,
		contactCreated: false,
		categoryAssigned: false,
		categoryName: '',
		categoryMissing: '',
		badgesAssigned: [],
		badgesMissing: [],
		queueAssigned: false,
		queueName: '',
		queueMissing: '',
		notificationsSent: {
			email: 0,
			sms: 0,
		},
		attachmentsUploaded: [],
		attachmentsFailed: [],
		noteAdded: false,
		customNoteAdded: false,
	};
}

export function createEmptyDebug(): ExecutionDebug {
	return {
		classification: '',
		contactLookupField: '',
		matchType: {
			name: '',
			address: '',
		},
		reason: '',
		clientsChecked: 0,
		executionTimeMs: 0,
	};
}

export function createEmptyExecutionResult(): ExecutionResult {
	return {
		success: false,
		error: null,
		jobUuid: '',
		jobNumber: '',
		clientUuid: '',
		action: '',
		summary: createEmptySummary(),
		debug: createEmptyDebug(),
		createdRecords: createEmptyCreatedRecords(),
		partialFailures: [],
		warnings: [],
		alreadyProcessed: false,
		resumed: false,
	};
}

export function createEmptyUpdateResult(): JobUpdateResult {
	return {
		success: false,
		error: null,
		jobUuid: '',
		jobNumber: '',
		fieldsUpdated: [],
		badgesAssigned: [],
		badgesMissing: [],
		attachmentsUploaded: [],
		attachmentsFailed: [],
		noteAdded: false,
		createdRecords: createEmptyCreatedRecordsUpdate(),
		categoryName: '',
		queueName: '',
		partialFailures: [],
		warnings: [],
	};
}
