/**
 * Additional Options Properties (Create Job)
 */

import type { INodeProperties } from 'n8n-workflow';

export const additionalOptionsProperties: INodeProperties[] = [
	{
		displayName: 'Additional Options',
		name: 'additionalOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: {
			show: {
				operation: ['create'],
			},
		},
		options: [
			{
				displayName: 'Individual Name Format',
				name: 'nameFormat',
				type: 'options',
				options: [
					{
						name: 'First Last',
						value: 'firstLast',
						description: 'Store as "John Smith"',
					},
					{
						name: 'Last, First',
						value: 'lastFirst',
						description: 'Store as "Smith, John" (ServiceM8 default)',
					},
				],
				default: 'firstLast',
				description: 'How individual client names are formatted. Must match your ServiceM8 settings for deduplication to work correctly.',
			},
			{
				displayName: 'Duplicate Protection',
				name: 'duplicateProtection',
				type: 'options',
				options: [
					{
						name: 'Same Input on the Same Day (Recommended)',
						value: 'input',
						description: 'An item with exactly the same values on the same day reuses the job made the first time. Protects Retry on Fail, Retry Execution and webhooks that fire twice.',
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
				description: 'How the node recognises a repeat of a request it has already handled. A repeat finishes or returns the existing job instead of creating another one.',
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
				description: 'Whether to include all created record UUIDs in the output (client, contact, job contact, notes, attachments)',
			},
		],
	},
];
