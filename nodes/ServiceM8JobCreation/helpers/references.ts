/**
 * Reference resolution for categories, badges and queues.
 *
 * Accepts whatever an expression produces: a uuid, a name, an array of either,
 * a comma/semicolon/newline separated string, or a JSON array string. Each
 * entry is matched by uuid first, then by name (case- and spacing-insensitive).
 */

export interface NamedRecord {
	uuid: string;
	name: string;
}

export interface ResolveResult {
	resolved: NamedRecord[];
	missing: string[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
	return UUID_RE.test(value.trim());
}

/**
 * Flatten any input into a list of trimmed, non-empty string tokens.
 */
export function toTokens(input: unknown): string[] {
	if (input === undefined || input === null) return [];

	if (Array.isArray(input)) {
		return input.flatMap((v) => toTokens(v));
	}

	if (typeof input === 'object') {
		const o = input as Record<string, unknown>;
		// Allow objects such as { uuid } or { name } or { value } from upstream nodes.
		for (const key of ['uuid', 'value', 'name', 'id']) {
			if (typeof o[key] === 'string' && o[key]) return toTokens(o[key]);
		}
		return [];
	}

	const text = String(input).trim();
	if (!text) return [];

	if (text.startsWith('[') && text.endsWith(']')) {
		try {
			return toTokens(JSON.parse(text));
		} catch {
			// fall through to splitting
		}
	}

	return text
		.split(/[,;\n]/)
		.map((t) => t.trim().replace(/^["']|["']$/g, '').trim())
		.filter(Boolean);
}

function normalizeName(value: string): string {
	return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function resolveReferences(available: NamedRecord[], input: unknown): ResolveResult {
	const resolved: NamedRecord[] = [];
	const missing: string[] = [];
	const seen = new Set<string>();

	for (const token of toTokens(input)) {
		let match: NamedRecord | undefined;
		if (isUuid(token)) {
			match = available.find((r) => r.uuid.toLowerCase() === token.toLowerCase());
		}
		if (!match) {
			const wanted = normalizeName(token);
			match = available.find((r) => r.name && normalizeName(r.name) === wanted);
		}

		if (match) {
			if (!seen.has(match.uuid)) {
				seen.add(match.uuid);
				resolved.push({ uuid: match.uuid, name: match.name });
			}
		} else {
			missing.push(token);
		}
	}

	return { resolved, missing };
}
