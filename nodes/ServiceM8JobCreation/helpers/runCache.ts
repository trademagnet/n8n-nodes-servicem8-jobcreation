/**
 * Per-run cache
 *
 * Reference lists (clients, contacts, categories, badges, queues) are fetched
 * once per node run and shared by every item, instead of once per item. Records
 * this run creates are added to the cache so later items see them.
 */

import type { IExecuteFunctions } from 'n8n-workflow';
import type {
	ServiceM8Badge,
	ServiceM8Category,
	ServiceM8Client,
	ServiceM8Contact,
	ServiceM8Queue,
} from '../types';
import { parseArrayResponse, serviceM8Request } from './api';

interface RunCache {
	clients?: Promise<ServiceM8Client[]>;
	contacts?: Promise<ServiceM8Contact[]>;
	categories?: Promise<ServiceM8Category[]>;
	badges?: Promise<ServiceM8Badge[]>;
	queues?: Promise<ServiceM8Queue[]>;
}

const caches = new WeakMap<object, RunCache>();

function cacheFor(context: IExecuteFunctions): RunCache {
	let cache = caches.get(context);
	if (!cache) {
		cache = {};
		caches.set(context, cache);
	}
	return cache;
}

function fetchActive<T>(context: IExecuteFunctions, object: string): Promise<T[]> {
	return serviceM8Request(context, {
		method: 'GET',
		endpoint: `/api_1.0/${object}.json`,
		query: { $filter: 'active eq 1' },
	}).then((r) => parseArrayResponse<T>(r));
}

function memo<K extends keyof RunCache>(
	context: IExecuteFunctions,
	key: K,
	object: string,
): NonNullable<RunCache[K]> {
	const cache = cacheFor(context);
	if (!cache[key]) {
		const p = fetchActive(context, object);
		// Do not cache a failure: the next item (or retry) should try again.
		p.catch(() => {
			if (cache[key] === p) delete cache[key];
		});
		cache[key] = p as RunCache[K];
	}
	return cache[key] as NonNullable<RunCache[K]>;
}

export const getAllClients = (c: IExecuteFunctions) => memo(c, 'clients', 'company');
export const getAllContacts = (c: IExecuteFunctions) => memo(c, 'contacts', 'companycontact');
export const getAllCategories = (c: IExecuteFunctions) => memo(c, 'categories', 'category');
export const getAllBadges = (c: IExecuteFunctions) => memo(c, 'badges', 'badge');
export const getAllQueues = (c: IExecuteFunctions) => memo(c, 'queues', 'queue');

export async function rememberClient(context: IExecuteFunctions, client: ServiceM8Client): Promise<void> {
	const list = await getAllClients(context);
	if (!list.some((c) => c.uuid === client.uuid)) list.push(client);
}

export async function rememberContact(context: IExecuteFunctions, contact: ServiceM8Contact): Promise<void> {
	const list = await getAllContacts(context);
	if (!list.some((c) => c.uuid === contact.uuid)) list.push(contact);
}
