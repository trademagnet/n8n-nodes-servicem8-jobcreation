/**
 * Idempotency
 *
 * Every record this node creates gets a uuid derived from a per-item seed.
 * ServiceM8 treats a POST with an existing uuid as an update, so whenever the
 * same seed comes round again (n8n Retry on Fail, "Retry execution", a webhook
 * that fires twice) the node finds and finishes the records it already made
 * instead of creating duplicates.
 *
 * Seed modes:
 * - input (default): workflow + node + item position + a fingerprint of the
 *   item's input values + the UTC date. Identical input on the same day is
 *   treated as the same job.
 * - execution: workflow + node + execution id + item position. Protects n8n's
 *   Retry on Fail only.
 * - custom: workflow + node + a key you supply (e.g. a form submission id).
 *   Protects across executions with no time limit.
 * - off: a random seed. No protection.
 */

import { createHash, randomUUID } from 'crypto';
import type { IExecuteFunctions } from 'n8n-workflow';

export type DuplicateProtection = 'input' | 'execution' | 'custom' | 'off';

export interface IdempotencyScope {
	seed: string;
	mode: DuplicateProtection;
	uuid: (role: string) => string;
	/** Start a new scope that avoids records from the old one (used when the old job was deleted). */
	fork: (reason: string) => IdempotencyScope;
}

/**
 * Turn a seed and a role ("job", "client", "note:system"...) into a stable,
 * RFC 4122-shaped uuid (version 5 layout, sha256-based).
 */
export function deriveUuid(seed: string, role: string): string {
	const hex = createHash('sha256').update(`servicem8-jobcreation|${seed}|${role}`).digest('hex');
	const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
	return [
		hex.slice(0, 8),
		hex.slice(8, 12),
		'5' + hex.slice(13, 16),
		variant + hex.slice(17, 20),
		hex.slice(20, 32),
	].join('-');
}

/**
 * Stable fingerprint of an arbitrary value (key order independent).
 */
export function fingerprint(value: unknown): string {
	return createHash('sha256').update(stableStringify(value)).digest('hex').slice(0, 32);
}

function stableStringify(value: unknown): string {
	if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
	if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
	const obj = value as Record<string, unknown>;
	return `{${Object.keys(obj)
		.sort()
		.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
		.join(',')}}`;
}

function makeScope(seed: string, mode: DuplicateProtection): IdempotencyScope {
	return {
		seed,
		mode,
		uuid: (role: string) => deriveUuid(seed, role),
		fork: (reason: string) => makeScope(`${seed}|fork|${reason}`, mode),
	};
}

export function getIdempotencyScope(
	context: IExecuteFunctions,
	itemIndex: number,
	operation: string,
	mode: DuplicateProtection,
	inputFingerprintSource: unknown,
	customKey: string,
): IdempotencyScope {
	const node = context.getNode();
	const base = `${safeWorkflowId(context)}|${node.id ?? node.name}|${operation}`;

	if (mode === 'custom') {
		const key = (customKey ?? '').toString().trim();
		if (key) return makeScope(`custom|${base}|${key}`, 'custom');
		// No key given: fall back to the default rather than turning protection off.
		mode = 'input';
	}

	if (mode === 'execution') {
		const executionId = safeExecutionId(context);
		if (executionId) return makeScope(`exec|${base}|${executionId}|${itemIndex}`, 'execution');
		mode = 'input';
	}

	if (mode === 'input') {
		const day = new Date().toISOString().slice(0, 10);
		return makeScope(
			`input|${base}|${itemIndex}|${day}|${fingerprint(inputFingerprintSource)}`,
			'input',
		);
	}

	return makeScope(`off|${randomUUID()}`, 'off');
}

function safeExecutionId(context: IExecuteFunctions): string {
	try {
		const id = context.getExecutionId();
		return id && id !== '__UNKNOWN__' ? String(id) : '';
	} catch {
		return '';
	}
}

function safeWorkflowId(context: IExecuteFunctions): string {
	try {
		return String(context.getWorkflow().id ?? '');
	} catch {
		return '';
	}
}
