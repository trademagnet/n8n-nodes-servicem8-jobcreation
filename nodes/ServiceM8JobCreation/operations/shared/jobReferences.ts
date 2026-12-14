/**
 * Category / Badges / Queue resolution
 *
 * Each accepts a uuid, a name, or (badges) a list of either, from the dropdown
 * or from an expression. Values that do not match anything active in
 * ServiceM8 are reported in the *Missing fields and `warnings`, never sent to
 * ServiceM8 (which would reject the whole request).
 */

import type { IExecuteFunctions } from 'n8n-workflow';
import { getAllBadges, getAllCategories, getAllQueues } from '../../helpers/runCache';
import { resolveReferences, toTokens, type NamedRecord } from '../../helpers/references';

export interface JobReferencesInput {
	enableCategory: boolean;
	categoryInput: unknown;
	enableBadges: boolean;
	badgesInput: unknown;
	enableQueue: boolean;
	queueInput: unknown;
}

export interface JobReferences {
	categoryUuid?: string;
	categoryName: string;
	categoryMissing: string;
	badges: NamedRecord[];
	badgesMissing: string[];
	queueUuid?: string;
	queueName: string;
	queueMissing: string;
	warnings: string[];
}

function resolveSingle(
	label: string,
	available: NamedRecord[],
	input: unknown,
	warnings: string[],
): { uuid?: string; name: string; missing: string } {
	const { resolved, missing } = resolveReferences(available, input);
	if (missing.length > 0) {
		warnings.push(`${label} not found in ServiceM8: ${missing.map((m) => `"${m}"`).join(', ')}`);
	}
	if (resolved.length === 0) {
		return { name: '', missing: missing.join(', ') };
	}
	if (resolved.length > 1) {
		warnings.push(`Only one ${label.toLowerCase()} can be set; used "${resolved[0].name}"`);
	}
	return { uuid: resolved[0].uuid, name: resolved[0].name, missing: missing.join(', ') };
}

export async function resolveJobReferences(
	context: IExecuteFunctions,
	input: JobReferencesInput,
): Promise<JobReferences> {
	const warnings: string[] = [];
	const result: JobReferences = {
		categoryName: '',
		categoryMissing: '',
		badges: [],
		badgesMissing: [],
		queueName: '',
		queueMissing: '',
		warnings,
	};

	if (input.enableCategory && toTokens(input.categoryInput).length > 0) {
		const c = resolveSingle('Category', await getAllCategories(context), input.categoryInput, warnings);
		result.categoryUuid = c.uuid;
		result.categoryName = c.name;
		result.categoryMissing = c.missing;
	}

	if (input.enableQueue && toTokens(input.queueInput).length > 0) {
		const q = resolveSingle('Queue', await getAllQueues(context), input.queueInput, warnings);
		result.queueUuid = q.uuid;
		result.queueName = q.name;
		result.queueMissing = q.missing;
	}

	if (input.enableBadges && toTokens(input.badgesInput).length > 0) {
		const { resolved, missing } = resolveReferences(await getAllBadges(context), input.badgesInput);
		result.badges = resolved;
		result.badgesMissing = missing;
		if (missing.length > 0) {
			warnings.push(`Badges not found in ServiceM8: ${missing.map((m) => `"${m}"`).join(', ')}`);
		}
	}

	return result;
}

/**
 * Compare what was asked for with what ServiceM8 actually saved, and correct
 * `refs` (and add warnings) where it differs. ServiceM8 silently drops some
 * values, e.g. it takes Completed jobs out of their queue.
 */
export function verifyJobReferences(
	job: Record<string, unknown> | null,
	refs: JobReferences,
	warnings: string[],
): void {
	if (!job) return;
	if (refs.queueUuid && job.queue_uuid !== refs.queueUuid) {
		const why = /^(completed|unsuccessful)$/i.test(String(job.status ?? ''))
			? ` because the job is ${String(job.status)} (ServiceM8 removes finished jobs from queues)`
			: '';
		warnings.push(`Queue "${refs.queueName}" was not kept by ServiceM8${why}`);
		refs.queueMissing = refs.queueName;
		refs.queueUuid = undefined;
		refs.queueName = '';
	}
	if (refs.categoryUuid && job.category_uuid !== refs.categoryUuid) {
		warnings.push(`Category "${refs.categoryName}" was not kept by ServiceM8`);
		refs.categoryMissing = refs.categoryName;
		refs.categoryUuid = undefined;
		refs.categoryName = '';
	}
	if (refs.badges.length > 0) {
		const saved = new Set(parseJobBadges(job.badges));
		const dropped = refs.badges.filter((b) => !saved.has(b.uuid));
		if (dropped.length > 0) {
			warnings.push(`Badges not kept by ServiceM8: ${dropped.map((b) => b.name).join(', ')}`);
			refs.badges = refs.badges.filter((b) => saved.has(b.uuid));
			refs.badgesMissing.push(...dropped.map((b) => b.name));
		}
	}
}

/**
 * Parse a job's `badges` field (a JSON-encoded array string) into uuids.
 */
export function parseJobBadges(value: unknown): string[] {
	if (Array.isArray(value)) return value.map(String);
	if (typeof value !== 'string' || !value.trim()) return [];
	try {
		const parsed = JSON.parse(value);
		return Array.isArray(parsed) ? parsed.map(String) : [];
	} catch {
		return [];
	}
}
