/**
 * Client Creation Operations
 * Create client and company contact (with idempotent, pre-derived uuids)
 */

import type { IExecuteFunctions } from 'n8n-workflow';
import type { AddressParts, ServiceM8Client, ServiceM8Contact } from '../../types';
import { createClient, createCompanyContact } from '../../helpers/api';
import { rememberClient, rememberContact } from '../../helpers/runCache';
import { checkContactExistsOnClient, type ContactIdentifiers } from './contactLookup';
import { findNextAvailableName } from '../../helpers/clientMatcher';

export interface ClientCreateInput {
	clientName: string;
	isIndividual: number;
	clientAddress: string;
	clientAddressParts: AddressParts;
}

export interface ContactCreateInput {
	companyUuid: string;
	firstName: string;
	lastName: string;
	email?: string;
	phone?: string | null;
	mobile?: string | null;
}

export interface ClientCreateResult {
	clientUuid: string;
	clientCreated: boolean;
	clientName: string;
}

export interface ContactCreateResult {
	contactUuid?: string;
	contactCreated: boolean;
}

/**
 * Create a new client if needed
 * If needsNameSuffix is true, appends a number to the name to make it unique
 */
export async function createClientIfNeeded(
	context: IExecuteFunctions,
	needsClient: boolean,
	existingClientUuid: string | null,
	input: ClientCreateInput,
	needsNameSuffix: boolean = false,
	allClients: ServiceM8Client[] = [],
	personIdentityContacts: ServiceM8Contact[] = [],
	newClientUuid: string = '',
	itemIndex?: number,
): Promise<ClientCreateResult> {
	if (!needsClient && existingClientUuid) {
		return {
			clientUuid: existingClientUuid,
			clientCreated: false,
			clientName: input.clientName,
		};
	}

	// For individuals, if any matching contact already lives on a known client,
	// reuse that client rather than creating a suffixed duplicate.
	if (needsNameSuffix && personIdentityContacts.length > 0) {
		for (const contact of personIdentityContacts) {
			const existing = allClients.find((c) => c.uuid === contact.company_uuid);
			if (existing) {
				return {
					clientUuid: existing.uuid,
					clientCreated: false,
					clientName: existing.name,
				};
			}
		}
	}

	const clientName = needsNameSuffix
		? findNextAvailableName(input.clientName, allClients)
		: input.clientName;

	const clientUuid = await createClient(
		context,
		newClientUuid,
		{
			name: clientName,
			is_individual: input.isIndividual,
			address: input.clientAddress,
			address_street: input.clientAddressParts.street,
			address_city: input.clientAddressParts.city,
			address_state: input.clientAddressParts.state,
			address_postcode: input.clientAddressParts.postcode,
			address_country: input.clientAddressParts.country,
		},
		itemIndex,
	);

	await rememberClient(context, {
		uuid: clientUuid,
		name: clientName,
		is_individual: String(input.isIndividual),
		address: input.clientAddress,
		address_street: input.clientAddressParts.street,
		address_city: input.clientAddressParts.city,
		address_state: input.clientAddressParts.state,
		address_postcode: input.clientAddressParts.postcode,
		address_country: input.clientAddressParts.country,
		active: 1,
	});

	return {
		clientUuid,
		clientCreated: true,
		clientName,
	};
}

/**
 * Create a company contact if needed
 */
export async function createCompanyContactIfNeeded(
	context: IExecuteFunctions,
	needsContact: boolean,
	clientUuid: string,
	identifiers: ContactIdentifiers,
	input: ContactCreateInput,
	newContactUuid: string = '',
	itemIndex?: number,
): Promise<ContactCreateResult> {
	if (!needsContact) {
		return { contactCreated: false };
	}

	// The same person may already be on this client (matched on any identifier).
	const existing = await checkContactExistsOnClient(context, clientUuid, identifiers);
	if (existing) {
		return { contactUuid: existing.uuid, contactCreated: false };
	}

	const data = {
		company_uuid: clientUuid,
		first: input.firstName,
		last: input.lastName,
		email: input.email || undefined,
		phone: input.phone || undefined,
		mobile: input.mobile || undefined,
		type: 'BILLING',
	};
	const contactUuid = await createCompanyContact(context, newContactUuid, data, itemIndex);

	await rememberContact(context, {
		uuid: contactUuid,
		company_uuid: clientUuid,
		first: data.first,
		last: data.last,
		email: data.email ?? '',
		phone: data.phone ?? '',
		mobile: data.mobile ?? '',
		type: 'BILLING',
		active: 1,
	});

	return {
		contactUuid,
		contactCreated: true,
	};
}
