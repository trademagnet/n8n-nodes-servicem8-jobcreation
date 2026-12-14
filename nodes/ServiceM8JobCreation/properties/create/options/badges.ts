/**
 * Badges Properties (Create Job)
 */

import type { INodeProperties } from 'n8n-workflow';

export const badgesProperties: INodeProperties[] = [
	{
		displayName: 'Assign Badges',
		name: 'enableBadges',
		type: 'boolean',
		default: false,
		displayOptions: {
			show: {
				operation: ['create'],
			},
		},
		description: 'Whether to assign badges to the job',
	},
	{
		displayName: 'Set Badges From Expression',
		name: 'badgesDynamic',
		type: 'boolean',
		default: false,
		displayOptions: {
			show: {
				operation: ['create'],
				enableBadges: [true],
			},
		},
		description: 'Whether to set badges from an expression (names and/or UUIDs) instead of picking them from the list',
	},
	{
		displayName: 'Badges',
		name: 'badges',
		type: 'multiOptions',
		typeOptions: {
			loadOptionsMethod: 'getBadges',
		},
		default: [],
		displayOptions: {
			show: {
				operation: ['create'],
				enableBadges: [true],
				badgesDynamic: [false],
			},
		},
		description: 'Badges to apply to the job. Choose from the list, or specify names or UUIDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	},
	{
		displayName: 'Badges (Names or UUIDs)',
		name: 'badgeNames',
		type: 'string',
		default: '',
		placeholder: 'e.g. VIP, Warranty',
		displayOptions: {
			show: {
				operation: ['create'],
				enableBadges: [true],
				badgesDynamic: [true],
			},
		},
		description: 'An array of badge names and/or UUIDs, a comma-separated list, or a JSON array string, e.g. {{ ["VIP", "f15667a3-4a8c-4c48-8219-2212044e701b"] }}. Unknown values are reported in warnings and the job is still created.',
	},
];
