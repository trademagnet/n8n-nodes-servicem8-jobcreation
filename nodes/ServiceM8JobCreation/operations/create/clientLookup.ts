/**
 * Client Lookup Operations
 * Find and match existing clients with decision logic
 * Uses exact name matching (case-insensitive)
 * Note: ServiceM8 allows duplicate client names, so we prefer the client
 * that already has a matching contact when the email exists
 */

import type { IExecuteFunctions } from 'n8n-workflow';
import type {
	ServiceM8Client,
	ServiceM8Contact,
	MatchResult,
} from '../../types';
import { getAllClients } from '../../helpers/runCache';
import {
	findBestMatchingClient,
	determineAction,
	type ActionDecisionResult,
} from '../../helpers/clientMatcher';
import { normalizeForMatching } from '../../helpers/addressUtils';

export interface ClientLookupResult {
	allClients: ServiceM8Client[];
	matchResult: {
		client: ServiceM8Client | null;
		matchType: MatchResult;
		reason: string;
	};
}

export interface ActionResult extends ActionDecisionResult {
	matchType: MatchResult;
	matchReason: string;
	clientsChecked: number;
}

/**
 * Look up all active clients (both business and individual)
 * We need all clients to check for name conflicts and find suffix numbers
 */
export async function lookupClients(
	context: IExecuteFunctions,
): Promise<ServiceM8Client[]> {
	// Fetched once per node run and shared across items (see runCache).
	return getAllClients(context);
}

/**
 * Find the best matching client and determine action to take
 * Uses exact name matching only (case-insensitive)
 *
 * PRIORITY ORDER:
 * 1. Search ALL contacts with matching email/phone to find one on a client with matching name
 *    (This handles duplicate emails - find the contact that belongs to a matching client)
 * 2. Otherwise, find first client with exact name match
 */
export function findMatchingClientAndDetermineAction(
	clientName: string,
	allClients: ServiceM8Client[],
	isBusiness: boolean,
	kind: 'business' | 'person',
	existingContact: ServiceM8Contact | null,
	allMatchingContacts: ServiceM8Contact[] = [],
): ActionResult {
	let matchResult: {
		client: ServiceM8Client | null;
		matchType: MatchResult;
		reason: string;
	};

	// The contact we'll use for action determination (might be different from existingContact)
	let contactForAction: ServiceM8Contact | null = existingContact;

	// PRIORITY 1: Search ALL matching contacts to find one on a client with matching name.
	// For BUSINESSES we still require a normalized name match — same email shared across
	// distinct businesses should remain disambiguated by name.
	// For INDIVIDUALS (persons) the contact's company_uuid is treated as authoritative —
	// if the same person (verified by email/phone) is already linked to a client, reuse it
	// regardless of how the client name is formatted (e.g. "List, David" vs "David List").
	if (allMatchingContacts.length > 0) {
		const normalizedInputName = normalizeForMatching(clientName);

		if (isBusiness) {
			for (const contact of allMatchingContacts) {
				const contactClient = allClients.find(c => c.uuid === contact.company_uuid);
				if (contactClient && normalizeForMatching(contactClient.name) === normalizedInputName) {
					contactForAction = contact;
					matchResult = {
						client: contactClient,
						matchType: { name: 'exact', address: 'none' },
						reason: `Exact name match (via existing contact): "${contactClient.name}"`,
					};
					break;
				}
			}
		} else {
			// Individual: prefer exact name match if available, otherwise trust contact identity
			let nameMatched: { contact: ServiceM8Contact; client: ServiceM8Client } | null = null;
			let identityFallback: { contact: ServiceM8Contact; client: ServiceM8Client } | null = null;

			for (const contact of allMatchingContacts) {
				const contactClient = allClients.find(c => c.uuid === contact.company_uuid);
				if (!contactClient) continue;
				if (normalizeForMatching(contactClient.name) === normalizedInputName) {
					nameMatched = { contact, client: contactClient };
					break;
				}
				if (!identityFallback) {
					identityFallback = { contact, client: contactClient };
				}
			}

			const chosen = nameMatched ?? identityFallback;
			if (chosen) {
				contactForAction = chosen.contact;
				matchResult = {
					client: chosen.client,
					matchType: { name: nameMatched ? 'exact' : 'none', address: 'none' },
					reason: nameMatched
						? `Exact name match (via existing contact): "${chosen.client.name}"`
						: `Reused existing client "${chosen.client.name}" via contact identity (email/phone)`,
				};
			}
		}
	}

	// PRIORITY 2: No contact found on a matching client, use normal name matching
	if (!matchResult!) {
		matchResult = findBestMatchingClient(clientName, allClients);
	}

	// Determine what action to take
	const actionResult = determineAction({
		contactExists: contactForAction !== null,
		existingContactClientUuid: contactForAction?.company_uuid || null,
		matchedClient: matchResult.client,
		matchType: matchResult.matchType,
		matchReason: matchResult.reason,
		isBusiness,
		kind,
	});

	return {
		...actionResult,
		matchType: matchResult.matchType,
		matchReason: matchResult.reason,
		clientsChecked: allClients.length,
	};
}
