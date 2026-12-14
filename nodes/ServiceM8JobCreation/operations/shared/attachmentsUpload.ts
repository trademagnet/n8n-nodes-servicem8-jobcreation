/**
 * Attachment Upload Operations
 * Two-step attachment upload process for ServiceM8
 * Step 1: Create attachment metadata record (with a pre-derived uuid, so a retry
 *         updates the same record instead of adding a second copy)
 * Step 2: Upload binary file content
 *
 * Supports three modes:
 * - allBinary: Automatically upload all binary properties from the item
 * - urlList: Download and upload from a list of URLs
 * - manual: Manually specified attachments
 */

import type { IExecuteFunctions } from 'n8n-workflow';
import { upsertRecord, uploadAttachmentBinary } from '../../helpers/api';
import { toTokens } from '../../helpers/references';

export type AttachmentMode = 'allBinary' | 'urlList' | 'manual';

export interface AttachmentInput {
	sourceType: 'binary' | 'url';
	binaryPropertyName?: string;
	fileUrl?: string;
	fileName?: string;
	fileType?: string;
}

export interface AttachmentUploadResult {
	uuid: string;
	fileName: string;
}

export interface AttachmentsResult {
	attachmentsUploaded: string[];
	/** "<source>: <reason>" for each attachment that failed. */
	attachmentsFailed: string[];
	attachmentUuids: string[];
}

export interface AttachmentsConfig {
	enableAttachments: boolean;
	attachmentMode: AttachmentMode;
	attachmentUrlList: unknown;
	attachmentsInput: { attachment?: AttachmentInput[] };
}

/** Gives each attachment a stable uuid, e.g. scope.uuid('attachment:0'). */
export type AttachmentUuidFactory = (key: string) => string;

const MIME_TO_EXT: Record<string, string> = {
	'application/pdf': '.pdf',
	'image/jpeg': '.jpg',
	'image/jpg': '.jpg',
	'image/png': '.png',
	'image/gif': '.gif',
	'image/webp': '.webp',
	'image/heic': '.heic',
	'image/heif': '.heif',
	'image/bmp': '.bmp',
	'image/tiff': '.tif',
	'application/msword': '.doc',
	'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
	'application/vnd.ms-excel': '.xls',
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
	'text/plain': '.txt',
	'text/csv': '.csv',
	'video/mp4': '.mp4',
	'video/quicktime': '.mov',
	'application/zip': '.zip',
};

const EXT_TO_MIME: Record<string, string> = Object.fromEntries(
	Object.entries(MIME_TO_EXT).map(([mime, ext]) => [ext, mime]),
);

function extensionOf(fileName: string): string {
	const match = /\.([a-z0-9]{1,8})$/i.exec(fileName);
	return match ? '.' + match[1].toLowerCase() : '';
}

function getFileExtension(fileName: string, mimeType?: string): string {
	const ext = extensionOf(fileName);
	if (ext) return ext;
	const base = (mimeType || '').split(';')[0].trim().toLowerCase();
	return MIME_TO_EXT[base] ?? '.bin';
}

function guessMime(fileName: string, declared?: string): string {
	const base = (declared || '').split(';')[0].trim().toLowerCase();
	if (base && base !== 'application/octet-stream') return base;
	return EXT_TO_MIME[extensionOf(fileName)] ?? 'application/octet-stream';
}

function withExtension(fileName: string, mimeType: string): string {
	return extensionOf(fileName) ? fileName : fileName + getFileExtension(fileName, mimeType);
}

async function createAndUpload(
	context: IExecuteFunctions,
	jobUuid: string,
	attachmentUuid: string,
	buffer: Buffer,
	fileName: string,
	mimeType: string,
): Promise<AttachmentUploadResult> {
	if (buffer.length === 0) {
		throw new Error('file is empty');
	}
	const uuid = await upsertRecord(context, 'attachment', attachmentUuid, {
		related_object: 'job',
		related_object_uuid: jobUuid,
		attachment_name: fileName,
		file_type: getFileExtension(fileName, mimeType),
		active: 1,
	});
	await uploadAttachmentBinary(context, uuid, buffer, fileName, mimeType);
	return { uuid, fileName };
}

async function uploadBinaryProperty(
	context: IExecuteFunctions,
	itemIndex: number,
	jobUuid: string,
	binaryPropertyName: string,
	attachmentUuid: string,
	overrideFileName?: string,
): Promise<AttachmentUploadResult> {
	const binaryData = context.helpers.assertBinaryData(itemIndex, binaryPropertyName);
	const buffer = await context.helpers.getBinaryDataBuffer(itemIndex, binaryPropertyName);
	const mimeType = guessMime(binaryData.fileName || '', binaryData.mimeType);
	const fileName = withExtension(
		overrideFileName || binaryData.fileName || binaryPropertyName,
		mimeType,
	);
	return createAndUpload(context, jobUuid, attachmentUuid, buffer, fileName, mimeType);
}

function fileNameFromUrl(fileUrl: string): string {
	try {
		const last = new URL(fileUrl).pathname.split('/').filter(Boolean).pop() || '';
		return decodeURIComponent(last);
	} catch {
		return '';
	}
}

function fileNameFromDisposition(header: unknown): string {
	if (typeof header !== 'string') return '';
	const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header);
	if (star) {
		try {
			return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
		} catch {
			// ignore
		}
	}
	const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
	return plain ? plain[1].trim() : '';
}

async function uploadFromUrl(
	context: IExecuteFunctions,
	jobUuid: string,
	fileUrl: string,
	attachmentUuid: string,
	customFileName?: string,
): Promise<AttachmentUploadResult> {
	const response = (await context.helpers.httpRequest({
		method: 'GET',
		url: fileUrl,
		encoding: 'arraybuffer',
		returnFullResponse: true,
	})) as { body: ArrayBuffer | Buffer; headers: Record<string, string> };

	const buffer = Buffer.isBuffer(response.body) ? response.body : Buffer.from(response.body);
	const baseName =
		customFileName ||
		fileNameFromDisposition(response.headers?.['content-disposition']) ||
		fileNameFromUrl(fileUrl) ||
		'download';
	const mimeType = guessMime(baseName, response.headers?.['content-type']);
	const fileName = withExtension(baseName, mimeType);

	return createAndUpload(context, jobUuid, attachmentUuid, buffer, fileName, mimeType);
}

function getAllBinaryPropertyNames(context: IExecuteFunctions, itemIndex: number): string[] {
	const item = context.getInputData()[itemIndex];
	return item?.binary ? Object.keys(item.binary) : [];
}

function reason(error: unknown): string {
	return ((error as Error)?.message || String(error)).replace(/\s+/g, ' ').slice(0, 300);
}

/**
 * Upload attachments to a job - handles all three modes
 */
export async function uploadAttachments(
	context: IExecuteFunctions,
	itemIndex: number,
	jobUuid: string,
	config: AttachmentsConfig,
	uuidFor: AttachmentUuidFactory,
): Promise<AttachmentsResult> {
	const uploaded: string[] = [];
	const failed: string[] = [];
	const uuids: string[] = [];

	if (!config.enableAttachments) {
		return { attachmentsUploaded: uploaded, attachmentsFailed: failed, attachmentUuids: uuids };
	}

	const tasks: Array<{ label: string; run: () => Promise<AttachmentUploadResult> }> = [];
	const mode = config.attachmentMode || 'allBinary';

	if (mode === 'allBinary') {
		for (const prop of getAllBinaryPropertyNames(context, itemIndex)) {
			tasks.push({
				label: prop,
				run: () => uploadBinaryProperty(context, itemIndex, jobUuid, prop, uuidFor(`attachment:binary:${prop}`)),
			});
		}
	} else if (mode === 'urlList') {
		toTokens(config.attachmentUrlList).forEach((url, i) => {
			tasks.push({
				label: url,
				run: () => uploadFromUrl(context, jobUuid, url, uuidFor(`attachment:url:${i}:${url}`)),
			});
		});
	} else {
		(config.attachmentsInput.attachment || []).forEach((a, i) => {
			if (a.sourceType === 'binary') {
				const prop = a.binaryPropertyName || 'data';
				tasks.push({
					label: a.fileName || prop,
					run: () =>
						uploadBinaryProperty(context, itemIndex, jobUuid, prop, uuidFor(`attachment:manual:${i}`), a.fileName),
				});
			} else if (a.fileUrl) {
				const url = a.fileUrl;
				tasks.push({
					label: a.fileName || url,
					run: () => uploadFromUrl(context, jobUuid, url, uuidFor(`attachment:manual:${i}`), a.fileName),
				});
			} else {
				failed.push(`attachment ${i + 1}: no File URL given`);
			}
		});
	}

	for (const task of tasks) {
		try {
			const result = await task.run();
			uploaded.push(result.fileName);
			uuids.push(result.uuid);
		} catch (error) {
			failed.push(`${task.label}: ${reason(error)}`);
		}
	}

	return { attachmentsUploaded: uploaded, attachmentsFailed: failed, attachmentUuids: uuids };
}
