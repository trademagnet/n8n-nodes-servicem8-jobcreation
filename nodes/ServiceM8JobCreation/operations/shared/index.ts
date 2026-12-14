/**
 * Shared Operations Index
 * Operations used by both Create and Update
 */

export {
	uploadAttachments,
	type AttachmentMode,
	type AttachmentInput,
	type AttachmentUploadResult,
	type AttachmentsResult,
	type AttachmentsConfig,
} from './attachmentsUpload';

export {
	resolveJobReferences,
	parseJobBadges,
	type JobReferences,
	type JobReferencesInput,
} from './jobReferences';

export {
	buildSystemReportNote,
	createNotes,
	type SystemReportInput,
	type NotesCreateResult,
} from './notesCreate';
