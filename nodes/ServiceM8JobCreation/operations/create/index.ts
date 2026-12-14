/**
 * Create Job Operations Index
 */

export { executeJobCreation } from './orchestrator';
export { processInput, normalizeJobStatus, normalizeEmail, type ProcessedInput } from './inputProcessor';
export { lookupContact, matchContacts, checkContactExistsOnClient, type ContactLookupResult } from './contactLookup';
export { lookupClients, findMatchingClientAndDetermineAction, type ActionResult } from './clientLookup';
export { createClientIfNeeded, createCompanyContactIfNeeded } from './clientCreate';
export { createNewJob, createNewJobContact, cleanupEmptyJobContacts, createJobWithContact } from './jobCreate';
export { sendNotifications, type NotificationsResult } from './notifications';
