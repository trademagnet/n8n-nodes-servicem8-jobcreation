/**
 * Category Properties (Create Job)
 */

import type { INodeProperties } from 'n8n-workflow';

export const categoryProperties: INodeProperties[] = [
	{
		displayName: 'Assign Category',
		name: 'enableCategory',
		type: 'boolean',
		default: false,
		displayOptions: {
			show: {
				operation: ['create'],
			},
		},
		description: 'Whether to assign a category to the job',
	},
	{
		displayName: 'Set Category From Expression',
		name: 'categoryDynamic',
		type: 'boolean',
		default: false,
		displayOptions: {
			show: {
				operation: ['create'],
				enableCategory: [true],
			},
		},
		description: 'Whether to set the category from an expression (a name or UUID) instead of picking it from the list',
	},
	{
		displayName: 'Category',
		name: 'category',
		type: 'options',
		typeOptions: {
			loadOptionsMethod: 'getCategories',
		},
		default: '',
		displayOptions: {
			show: {
				operation: ['create'],
				enableCategory: [true],
				categoryDynamic: [false],
			},
		},
		description: 'Category to assign to the job. Choose from the list, or specify a name or UUID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	},
	{
		displayName: 'Category (Name or UUID)',
		name: 'categoryName',
		type: 'string',
		default: '',
		placeholder: 'e.g. VIP or c23febb2-21f3-4410-a47a-22120612fc3b',
		displayOptions: {
			show: {
				operation: ['create'],
				enableCategory: [true],
				categoryDynamic: [true],
			},
		},
		description: 'A category name (any case) or UUID. If an array is given, the first match is used. Unknown values are reported in warnings and the job is still created.',
	},
];
