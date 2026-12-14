/**
 * Queue Properties (Create Job)
 */

import type { INodeProperties } from 'n8n-workflow';

export const queueProperties: INodeProperties[] = [
	{
		displayName: 'Assign to Queue',
		name: 'enableQueue',
		type: 'boolean',
		default: false,
		displayOptions: {
			show: {
				operation: ['create'],
			},
		},
		description: 'Whether to assign the job to a queue',
	},
	{
		displayName: 'Set Queue From Expression',
		name: 'queueDynamic',
		type: 'boolean',
		default: false,
		displayOptions: {
			show: {
				operation: ['create'],
				enableQueue: [true],
			},
		},
		description: 'Whether to set the queue from an expression (a name or UUID) instead of picking it from the list',
	},
	{
		displayName: 'Queue',
		name: 'queue',
		type: 'options',
		typeOptions: {
			loadOptionsMethod: 'getQueues',
		},
		default: '',
		displayOptions: {
			show: {
				operation: ['create'],
				enableQueue: [true],
				queueDynamic: [false],
			},
		},
		description: 'Queue to assign the job to. Choose from the list, or specify a name or UUID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	},
	{
		displayName: 'Queue (Name or UUID)',
		name: 'queueName',
		type: 'string',
		default: '',
		displayOptions: {
			show: {
				operation: ['create'],
				enableQueue: [true],
				queueDynamic: [true],
			},
		},
		description: 'A queue name (any case) or UUID. Unknown values are reported in warnings and the job is still created.',
	},
];
