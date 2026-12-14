# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.4.0] - 2026-12-14

### Fixed

- **Retry On Fail no longer creates duplicate jobs.** Two causes, both reproduced on n8n 2.50.9:
  - Successful runs returned `"error": ""`. n8n's retry loop treats any non-null `error` on the first output item as a failure, so with Retry On Fail every *successful* run was repeated up to Max Tries (one valid item → 3 jobs). Success now returns `"error": null`.
  - Retry On Fail re-runs the node for every input item, so one failing item re-created all the items before it. Every record now gets a UUID derived from the request; ServiceM8 treats a repeated UUID as an update, so repeats finish or return the original job instead of creating a new one.
- **Error output routing**: with *Continue (using error output)* failed items now go down the error branch (they used to go down the success branch).
- **Real ServiceM8 error messages** (e.g. "Job status is not valid") instead of "Request failed with status code 400". 401/403/404/429/5xx get a hint.
- **Contact matching across phone formats**: `+61 412 345 678`, `0412 345 678` and `0412345678` now match, in either the mobile or phone field. About 30% of stored mobiles in the test tenant could never be matched before.
- Update Job: badges are added to the job's existing badges instead of replacing them.
- Update Job: removed the "In Progress" status (ServiceM8 rejects it); added Unsuccessful.
- Non-Latin client names no longer all match each other (they normalised to an empty string).
- Notification templates: values containing `$&` or `$1` are no longer mangled.
- One failing notification recipient no longer stops the others.

### Added

- **Duplicate Protection** option (Same Input on the Same Day / Same Execution Only / Custom Key / Off) and **Idempotency Key**, on Create and Update.
- Output fields `alreadyProcessed`, `resumed`, `warnings`; Update also returns `partialFailures`, `categoryName`, `queueName`.
- Category, badges and queue accept **names or UUIDs** from the dropdown or an expression; badges accept arrays, comma-separated lists or JSON array strings. Category/queue/badges are set in the job's create call, and read back afterwards to warn about anything ServiceM8 dropped (e.g. queues on Completed jobs).
- Update Job: set Category and Queue (name or UUID); find the job by `1234`, `#1234` or UUID.
- Automatic retries with backoff for 429, 5xx and network errors (emails/SMS only on 429).
- Attachments: correct MIME type from the download, filenames from Content-Disposition or the URL path (query strings stripped), failure reasons reported.

### Changed

- Input is tidied up instead of rejected: missing names, missing contact details, messy emails, 1300/overseas numbers, any-case job statuses and over-long descriptions are handled with a warning. Only an unknown job status stops the item.
- Clients, contacts, categories, badges and queues are fetched once per run instead of once per item.

## [1.3.2] - 2026-04-14

### Fixed

- Contact lookup no longer uses the OData `or` operator (ServiceM8 returns 400 Bad Request). Now issues one GET per provided identifier (email/mobile/phone) and merges + dedupes the results client-side.

## [1.3.1] - 2026-04-14

### Fixed

- Contact lookup OData filter no longer wraps a single clause in parentheses (ServiceM8 returned 400 Bad Request on `(mobile eq '...')`). Parentheses are still used when multiple identifiers are OR'd together.

## [1.3.0] - 2026-04-14

### Fixed

- **Stopped Retry on Fail from creating duplicate jobs**
  - Once the job is created in ServiceM8, post-creation sub-steps (category, badges, queue, attachments, notifications, notes) no longer throw — failures are collected into a new `partialFailures` array on the output and returned as success.
  - Previously, a failure in any post-creation step caused n8n to retry the entire node, creating 2–3 duplicate jobs in ServiceM8.
  - Pre-creation failures (auth, network, validation) still throw and remain retryable.
- **Stopped duplicate "Name 1", "Name 2" clients for individuals**
  - For individuals (no business name), an existing contact matched by email/mobile/phone is now treated as authoritative — the contact's existing client is reused regardless of differences in name formatting (e.g. "List, David" vs "David List").
  - Contact lookup now queries email AND mobile AND phone in a single OR filter, with client-side case-insensitive comparison, so case differences and email-vs-phone-only stored contacts no longer miss.
  - Added a final safety check in client creation: even if upstream logic asks for a numbered suffix, if any matching contact already lives on a known client we reuse that client instead of creating a duplicate.

### Added

- `partialFailures: string[]` on the create-job output. Empty when everything succeeded; populated with `"<step>: <message>"` entries for any post-creation step that failed.

## [1.2.0] - 2026-02-03

### Fixed

- **Fixed client matching when same email exists on multiple clients**
  - Now searches ALL contacts with matching email to find one on a client with matching name
  - Previously only checked the first contact returned, which could be on a different client
  - Prevents unnecessary duplicate clients when resubmitting with same name + email

### Changed

- **Updated documentation** - ServiceM8 allows duplicate client names (not unique as previously thought)

### Known Limitations

- **`is_individual` field is read-only via API** - ServiceM8 ignores this field when creating/updating clients via API. All clients created via API will have `is_individual=0` (business). This is a ServiceM8 platform limitation.

## [1.1.0] - 2026-02-02

### Fixed

- **Client matching simplified to exact name matching** (case-insensitive)
  - For individuals: exact name + matching email → use existing; name conflict → create with suffix (e.g., "John Smith 1")
  - For businesses: exact name → use existing, add contact
- **Improved error handling** - actual ServiceM8 error messages now shown (e.g., "Name must be unique")
- **Fixed `is_individual` type** - now sent as string per API documentation

## [1.0.2] - 2026-02-01

### Fixed

- Client address fields (street, city, state, postcode) now save correctly to ServiceM8
  - Fixed parsing of n8n fixedCollection data structure for address inputs

## [1.0.0] - 2026-02-01

### Added

- **Create Job** operation with intelligent client/contact deduplication
  - Automatic contact lookup by email, mobile, or phone
  - Smart client matching using name and address similarity
  - Business vs individual classification
  - Decision matrix for create vs reuse logic
- **Update Job** operation with field updates and optional features
- Australian phone number normalization (mobile and landline)
- Configurable name format support (First Last / Last, First)
- Category assignment (dropdown or dynamic expression)
- Badge assignment (multi-select or comma-separated names)
- Queue assignment (dropdown or dynamic expression)
- Email and SMS notifications with customizable templates
  - Message placeholders: {{name}}, {{jobNumber}}, {{clientName}}, {{jobAddress}}, {{jobDetails}}
- File attachment upload from binary data or URL list
- Custom and system notes on job creation
- Fixed output schema for predictable downstream processing
- Comprehensive error handling with soft and hard failures
- ServiceM8 API credentials with test endpoint validation
