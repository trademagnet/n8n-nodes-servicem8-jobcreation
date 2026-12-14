/**
 * Optional Features Properties (Update Job)
 */

import type { INodeProperties } from 'n8n-workflow';

export const updateOptionsProperties: INodeProperties[] = [
	// Badges
	{
		displayName: 'Add Badges',
		name: 'updateEnableBadges',
		type: 'boolean',
		default: false,
		displayOptions: {
			show: {
				operation: ['update'],
			},
		},
		description: 'Whether to add badges to the job. Existing badges on the job are kept.',
	},
	{
		displayName: 'Badges',
		name: 'updateBadges',
		type: 'multiOptions',
		typeOptions: {
			loadOptionsMethod: 'getBadges',
		},
		default: [],
		displayOptions: {
			show: {
				operation: ['update'],
				updateEnableBadges: [true],
			},
		},
		description: 'Badges to add to the job. Choose from the list, or specify names and/or UUIDs (array or comma-separated) using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	},

	// Attachments
	{
		displayName: 'Upload Attachments',
		name: 'updateEnableAttachments',
		type: 'boolean',
		default: false,
		displayOptions: {
			show: {
				operation: ['update'],
			},
		},
		description: 'Whether to upload attachments to the job',
	},
	{
		displayName: 'Attachment Mode',
		name: 'updateAttachmentMode',
		type: 'options',
		options: [
			{
				name: 'All Binary Data (Recommended)',
				value: 'allBinary',
				description: 'Automatically upload all binary data from the incoming item',
			},
			{
				name: 'URL List',
				value: 'urlList',
				description: 'Provide a comma-separated list of URLs to download and attach',
			},
		],
		default: 'allBinary',
		displayOptions: {
			show: {
				operation: ['update'],
				updateEnableAttachments: [true],
			},
		},
		description: 'How to specify attachments',
	},
	{
		displayName: 'URL List',
		name: 'updateAttachmentUrlList',
		type: 'string',
		default: '',
		placeholder: 'https://example.com/file1.pdf, https://example.com/file2.jpg',
		displayOptions: {
			show: {
				operation: ['update'],
				updateEnableAttachments: [true],
				updateAttachmentMode: ['urlList'],
			},
		},
		description: 'Comma-separated list of URLs to download and attach',
	},

	// Notes
	{
		displayName: 'Add Note',
		name: 'updateEnableNote',
		type: 'boolean',
		default: false,
		displayOptions: {
			show: {
				operation: ['update'],
			},
		},
		description: 'Whether to add a note to the job',
	},
	{
		displayName: 'Note Content',
		name: 'updateNoteContent',
		type: 'string',
		typeOptions: {
			rows: 4,
		},
		default: '',
		displayOptions: {
			show: {
				operation: ['update'],
				updateEnableNote: [true],
			},
		},
		description: 'Note content to add to the job',
	},

	// Additional Options
	{
		displayName: 'Additional Options',
		name: 'updateAdditionalOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: {
			show: {
				operation: ['update'],
			},
		},
		options: [
			{
				displayName: 'Duplicate Protection',
				name: 'duplicateProtection',
				type: 'options',
				options: [
					{
						name: 'Same Input on the Same Day (Recommended)',
						value: 'input',
						description: 'An item with exactly the same values on the same day updates the same notes instead of adding new ones. Protects Retry on Fail, Retry Execution and webhooks that fire twice.',
					},
					{
						name: 'Same Execution Only',
						value: 'execution',
						description: 'Protects only against n8n Retry on Fail within one execution',
					},
					{
						name: 'Custom Key',
						value: 'custom',
						description: 'Use the Idempotency Key below (e.g. a form submission ID). The same key always maps to the same job.',
					},
					{
						name: 'Off',
						value: 'off',
						description: 'Every run creates new records, including retries',
					},
				],
				default: 'input',
				description: 'How the node recognises a repeat of a request it has already handled. A repeat updates the notes and attachments it added before instead of adding new ones.',
			},
			{
				displayName: 'Idempotency Key',
				name: 'idempotencyKey',
				type: 'string',
				default: '',
				placeholder: 'e.g. {{ $json.submissionId }}',
				description: 'A value that uniquely identifies this request. Used when Duplicate Protection is Custom Key (or when it is not set).',
			},
			{
				displayName: 'Return Headers',
				name: 'returnHeaders',
				type: 'boolean',
				default: false,
				description: 'Whether to include all created record UUIDs in the output (notes, attachments)',
			},
		],
	},
];
