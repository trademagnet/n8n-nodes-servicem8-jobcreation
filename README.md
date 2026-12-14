# n8n-nodes-servicem8-jobcreation

A custom n8n community node for creating and updating ServiceM8 jobs with **intelligent client/contact deduplication**.

This node consolidates what would typically be a 50+ node workflow into a single, configurable node that handles:
- Client lookup and matching
- Contact deduplication
- Business vs individual classification
- Job creation with all optional features
- Job updates with badges, attachments, and notes

## Installation

### Community Node (Recommended)
1. Go to **Settings** > **Community Nodes**
2. Select **Install**
3. Enter `n8n-nodes-servicem8-jobcreation`
4. Click **Install**

### Manual Installation
```bash
npm install n8n-nodes-servicem8-jobcreation
```

## Credentials

This node requires ServiceM8 API credentials. Create a new credential of type **ServiceM8 API** with your API key.

To get your API key:
1. Log into ServiceM8
2. Go to **Settings** > **API & Webhooks**
3. Generate or copy your API key

---

## Operations

### Create Job

Creates a new ServiceM8 job with intelligent client/contact deduplication.

#### Retries and Duplicate Protection

Safe to use with n8n's **Retry On Fail**, **Retry execution**, and webhooks that fire more than once.

Every record the node creates (client, contact, job, job contact, notes, attachments) gets a UUID derived from the request. ServiceM8 treats a repeat of the same UUID as an update, so a repeated request:

- **finishes** a job that an earlier attempt started but did not complete (`resumed: true`), or
- **returns** the job made the first time, without creating or sending anything again (`alreadyProcessed: true`).

How a "repeat" is recognised is set in **Additional Options > Duplicate Protection**:

| Mode | A repeat is... |
|------|----------------|
| Same Input on the Same Day (default) | the same workflow, node, item position and input values on the same UTC day |
| Same Execution Only | the same execution (n8n Retry On Fail only) |
| Custom Key | the same **Idempotency Key**, e.g. `{{ $json.submissionId }}`, at any time |
| Off | never (every run creates new records) |

Before v1.4.0, a successful run returned `"error": ""`. n8n's Retry On Fail treats any non-null `error` on the first item as a failure, so it re-ran successful runs until it reached Max Tries: one job became three. Success now returns `"error": null`.

#### How Deduplication Works

1. **Contact Lookup**: Matches existing contacts by email (any case) or phone. Phone numbers match whatever format they were stored in (`0412 345 678`, `+61412345678`, `+61 412 345 678`…), in either the mobile or the phone field.
2. **Client Matching**: If a contact is found, checks if it belongs to a matching client
3. **Decision Matrix**: Determines whether to use an existing client or create a new one based on exact name match (case and punctuation ignored) and business vs individual classification.

Clients and contacts are fetched once per node run and shared by all items.

#### Input Handling

Input is tidied up rather than rejected. Anything changed or ignored is listed in `warnings` and in the job's report note.

| Input | Handling |
|-------|----------|
| No name at all | Uses the email name, phone, or "Unknown Customer" |
| No email, phone or mobile | Job is still created; the contact cannot be matched to an existing one |
| Email like `Jane <JANE@x.com>`, `mailto:…`, several addresses | First valid address, lowercased. Invalid emails are ignored |
| 1300/1800/13xx, overseas numbers | Kept as typed (digits and leading +) instead of dropped |
| Job Status in any case or alias (`quote`, `WO`, `complete`) | Mapped to Quote / Work Order / Completed / Unsuccessful. Only an unknown status stops the item, before anything is created |
| Job Details over 65,535 bytes | Trimmed to ServiceM8's limit |
| Chinese, Arabic, emoji… in names/description | Warned: ServiceM8 stores these as `?` (notes keep them) |

#### Contact Information

| Field | Description |
|-------|-------------|
| First Name | Contact's first name |
| Last Name | Contact's last name (optional) |
| Email | Primary lookup identifier for deduplication |
| Phone | Landline number (Australian format supported) |
| Mobile | Mobile number (Australian format supported) |

#### Business Information

| Field | Description |
|-------|-------------|
| Business Name | If provided, client is created as a business; otherwise as individual |

#### Address Fields

**Client Address** (fixedCollection):
| Field | Description |
|-------|-------------|
| Street | Street address including unit/suite |
| City | City or suburb |
| State/Province | State, province, or region |
| Postcode | Postal or ZIP code |
| Country | Country name |

**Job Address**:
| Field | Description |
|-------|-------------|
| Job Address Same as Client | Toggle to use client address for job site |
| Job Address | Separate address fields (only shown when toggle is off) |

#### Job Information

| Field | Description |
|-------|-------------|
| Job Details | Multiline job description/notes |
| Job Status | Quote, Work Order, In Progress, or Completed |

#### Optional Features

All optional features have an enable toggle. When enabled, additional configuration fields appear.

Category, badges and queue accept **names or UUIDs**, from the dropdown or from an expression. They are resolved before the job is created and saved on the job in the same call. Values that don't exist are reported in `warnings` / `*Missing` and the job is still created. After saving, the node reads the job back and warns about anything ServiceM8 did not keep (it removes Completed jobs from queues, for example).

**Category Assignment**:
| Field | Description |
|-------|-------------|
| Assign Category | Toggle to enable |
| Set Category From Expression | Toggle between dropdown or expression input |
| Category | Dropdown selection (loads from ServiceM8) |
| Category (Name or UUID) | e.g. `VIP` or `{{ $json.categoryUuid }}` |

**Badges Assignment**:
| Field | Description |
|-------|-------------|
| Assign Badges | Toggle to enable |
| Set Badges From Expression | Toggle between multi-select or expression input |
| Badges | Multi-select dropdown (loads from ServiceM8) |
| Badges (Names or UUIDs) | An array, comma-separated list or JSON array string, names and UUIDs mixed, e.g. `{{ ["VIP", "f15667a3-4a8c-4c48-8219-2212044e701b"] }}` |

**Queue Assignment**:
| Field | Description |
|-------|-------------|
| Assign to Queue | Toggle to enable |
| Set Queue From Expression | Toggle between dropdown or expression input |
| Queue | Dropdown selection (loads from ServiceM8) |
| Queue (Name or UUID) | e.g. `new lead` or a queue UUID |

**Notifications**:
| Field | Description |
|-------|-------------|
| Enable Notifications | Toggle to enable |
| Notification Recipients | Collection of recipients (see below) |

Each notification recipient has the following options:

| Field | Description |
|-------|-------------|
| Notification Type | **Email** or **SMS** |
| Email Address | Recipient email (for Email type) |
| Phone Number | Recipient phone (for SMS type) |
| Recipient Name | Name used in greeting |
| Email Format | **HTML** or **Plain Text** (for Email type) |
| Custom Subject | Toggle to use custom email subject |
| Subject | Custom subject line (supports placeholders) |
| Custom Message | Toggle to use custom message content |
| Message (HTML) | Custom HTML email body (when format is HTML) |
| Message (Text) | Custom plain text email body (when format is Text) |
| SMS Message | Custom SMS message (max 160 chars recommended) |
| Include Attachments | Toggle to attach files to email |
| Attachment Source | **All Binary Data** or **Specific Property** |
| Binary Property | Property name when using specific property |

**Message Placeholders**: Custom messages support these placeholders:
- `{{name}}` - Recipient name
- `{{jobNumber}}` - Job number (e.g., "J00123")
- `{{clientName}}` - Client/customer name
- `{{jobAddress}}` - Job site address
- `{{jobDetails}}` - Job description

**Attachments**:
| Field | Description |
|-------|-------------|
| Enable Attachments | Toggle to enable |
| Attachment Mode | "All Binary Data" (auto-upload from previous node) or "URL List" |
| URL List | Comma-separated URLs to download and attach |

**Notes**:
| Field | Description |
|-------|-------------|
| Enable Custom Note | Toggle to add a custom note |
| Custom Note Content | Note text to add to the job |

*Note: A system report note is always created with job creation details.*

#### Additional Options

| Field | Description |
|-------|-------------|
| Individual Name Format | "First Last" or "Last, First" - must match your ServiceM8 settings |
| Duplicate Protection | How a repeated request is recognised (see Retries and Duplicate Protection) |
| Idempotency Key | Your own unique request id, for Custom Key mode |
| Return Headers | Include all created record UUIDs in output |

---

### Update Job

Updates an existing ServiceM8 job with optional badges, attachments, and notes.

#### Job Selection

| Field | Description |
|-------|-------------|
| Job Selection Mode | "Select from Dropdown" or "Enter Job Number" |
| Job | Dropdown selection of recent jobs |
| Job Number | `1234`, `#1234`, or the job UUID |

#### Update Fields

Collection of job fields that can be updated:
- Status (Quote, Work Order, Completed, Unsuccessful; any case from an expression)
- Job Description
- Job Address
- Category (name or UUID)
- Queue (name or UUID)

#### Optional Features

**Add Badges**: Added to the badges already on the job (not replaced). Names or UUIDs.
**Upload Attachments**: Same as Create operation
**Add Note**: Add a note to the job

#### Additional Options

| Field | Description |
|-------|-------------|
| Duplicate Protection / Idempotency Key | A repeated update rewrites the notes it added before instead of adding new ones |
| Return Headers | Include created record UUIDs (note, attachments) in output |

---

## Output Schema

Both operations return a **fixed schema** - all fields are always present (empty strings, false, or empty arrays when not applicable). This ensures predictable downstream processing.

### Create Job Output

```json
{
  "success": true,
  "error": null,
  "alreadyProcessed": false,
  "resumed": false,
  "warnings": ["Badges not found in ServiceM8: \"NonexistentBadge\""],
  "partialFailures": [],
  "jobUuid": "abc-123-def-456",
  "jobNumber": "J00789",
  "clientUuid": "xyz-789-uvw-012",
  "action": "created_client_and_contact",
  "summary": {
    "clientCreated": true,
    "contactCreated": true,
    "categoryAssigned": true,
    "categoryName": "Plumbing",
    "categoryMissing": "",
    "badgesAssigned": ["Urgent", "VIP"],
    "badgesMissing": ["NonexistentBadge"],
    "queueAssigned": true,
    "queueName": "Today",
    "queueMissing": "",
    "notificationsSent": {
      "email": 2,
      "sms": 1
    },
    "attachmentsUploaded": ["invoice.pdf", "photo.jpg"],
    "attachmentsFailed": [],
    "noteAdded": true,
    "customNoteAdded": false
  },
  "debug": {
    "classification": "business",
    "contactLookupField": "email",
    "matchType": {
      "name": "exact",
      "address": "near"
    },
    "reason": "Exact name match with existing client",
    "clientsChecked": 45,
    "executionTimeMs": 1234,
    "duplicateProtection": "input"
  },
  "createdRecords": {
    "clientUuid": "xyz-789-uvw-012",
    "companyContactUuid": "contact-456",
    "jobUuid": "abc-123-def-456",
    "jobContactUuid": "jc-789",
    "systemNoteUuid": "note-111",
    "customNoteUuid": "",
    "attachmentUuids": ["att-001", "att-002"]
  }
}
```

### Update Job Output

```json
{
  "success": true,
  "error": null,
  "jobUuid": "abc-123-def-456",
  "jobNumber": "J00789",
  "fieldsUpdated": ["status", "job_description"],
  "categoryName": "",
  "queueName": "",
  "warnings": [],
  "partialFailures": [],
  "badgesAssigned": ["Priority"],
  "badgesMissing": [],
  "attachmentsUploaded": ["document.pdf"],
  "attachmentsFailed": [],
  "noteAdded": true,
  "createdRecords": {
    "noteUuid": "note-333",
    "attachmentUuids": ["att-003"]
  }
}
```

### Error Output (On Error: Continue)

With **Continue (using error output)** a failed item goes down the error branch. Before v1.4.0 failed items went down the success branch with `success: false`.

With **Continue (regular output)** the failed item stays on the main output with the usual fields plus `error` and `errorDetails`:

```json
{
  "success": false,
  "error": "Job with number J99999 not found",
  "jobUuid": "",
  "jobNumber": "",
  "fieldsUpdated": [],
  "badgesAssigned": [],
  "badgesMissing": [],
  "attachmentsUploaded": [],
  "attachmentsFailed": [],
  "noteAdded": false,
  "createdRecords": {
    "noteUuid": "",
    "attachmentUuids": []
  }
}
```

---

## Error Handling

### Hard Failures (Node Stops)

| Error | Cause |
|-------|-------|
| `Job Status "…" is not a ServiceM8 status` | Unknown status. Nothing was created |
| `No job given to update` | Update operation with no job selected |
| `Job "…" not found in ServiceM8` | Job was deleted or doesn't exist |
| `ServiceM8 POST /api_1.0/job.json failed (HTTP 400): <ServiceM8's message>` | ServiceM8 rejected the request; the description says what to check |
| `Authorization failed - please check your credentials` | Bad or revoked API key |

Rate limits (429), ServiceM8 server errors (5xx) and dropped connections are retried automatically (up to 4 attempts, honouring `Retry-After`) before an error is raised. Emails and SMS are retried only on 429, so a message is never sent twice.

### Soft Failures (Reported in Output)

These don't stop execution but are reported in the output:

| Field | Meaning |
|-------|---------|
| `categoryMissing` | Category name not found in ServiceM8 |
| `badgesMissing` | One or more badge names not found |
| `queueMissing` | Queue name not found in ServiceM8 |
| `attachmentsFailed` | Files that failed to upload, with the reason |
| `partialFailures` | Any step after the job was created that failed (attachment, notification, note), with the reason |
| `warnings` | Input that was tidied up or ignored |

---

## Decision Matrix

### Business Client Matching

| Name Match | Address Match | Action |
|------------|---------------|--------|
| Exact | Any | Use existing client |
| Partial | Exact/Near | Use existing client |
| Partial | None | Create new client |
| None | Any | Create new client |

### Individual Client Matching

| Name Match | Address Match | Action |
|------------|---------------|--------|
| Exact | Exact | Use existing client |
| Exact | Different | Create new (different person, same name) |
| Partial | Exact/Near | Use existing client |
| None | Any | Create new client |

---

## Australian Phone Number Support

The node automatically normalizes Australian phone numbers:

| Input | Normalized |
|-------|------------|
| `0412345678` | `0412 345 678` |
| `+61412345678` | `0412 345 678` |
| `0298765432` | `02 9876 5432` |
| `98765432` | `02 9876 5432` (if looks like landline) |

---

## Name Format Configuration

ServiceM8 can store individual client names in two formats:

| Format | Example | When to Use |
|--------|---------|-------------|
| First Last | `John Smith` | If your ServiceM8 is configured for standard format |
| Last, First | `Smith, John` | If your ServiceM8 uses inverted format (default) |

**Important**: The name format setting must match your ServiceM8 configuration for deduplication to work correctly. Check your ServiceM8 settings under **Settings** > **Account Settings** > **Name Format**.

---

## ServiceM8 API Endpoints Used

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api_1.0/companycontact.json` | GET, POST | Contact lookup/create |
| `/api_1.0/company.json` | GET, POST | Client lookup/create |
| `/api_1.0/job.json` | GET, POST | Job create/update |
| `/api_1.0/jobcontact.json` | GET, POST, DELETE | Job contact management |
| `/api_1.0/category.json` | GET | Category lookup |
| `/api_1.0/badge.json` | GET | Badge lookup |
| `/api_1.0/jobbadge.json` | POST | Apply badge to job |
| `/api_1.0/queue.json` | GET | Queue lookup |
| `/api_1.0/jobqueue.json` | POST | Assign job to queue |
| `/api_1.0/jobnote.json` | POST | Create job note |
| `/api_1.0/note.json` | POST | Create note |
| `/api_1.0/Attachment.json` | POST | Create attachment metadata |
| `/api_1.0/Attachment/{uuid}.file` | POST | Upload attachment binary |
| `/platform_service_sms` | POST | Send SMS notification |
| `/platform_service_email` | POST | Send email notification |

---

## Development

### Build

```bash
npm run build
```

### Local Testing

```bash
npm run build
npm link
# Then in your n8n custom nodes directory:
npm link n8n-nodes-servicem8-jobcreation
```

### Project Structure

```
n8n-nodes-servicem8-jobcreation/
├── credentials/
│   └── ServiceM8Api.credentials.ts
├── nodes/
│   └── ServiceM8JobCreation/
│       ├── ServiceM8JobCreation.node.ts
│       ├── servicem8.svg
│       ├── execute.ts
│       ├── types/
│       │   ├── api.ts
│       │   ├── input.ts
│       │   ├── result.ts
│       │   └── index.ts
│       ├── helpers/
│       │   ├── api.ts
│       │   ├── phoneUtils.ts
│       │   ├── addressUtils.ts
│       │   └── clientMatcher.ts
│       ├── methods/
│       │   ├── loadOptions.ts
│       │   └── index.ts
│       ├── properties/
│       │   ├── operation.ts
│       │   ├── create/
│       │   │   ├── contact.ts
│       │   │   ├── business.ts
│       │   │   ├── address.ts
│       │   │   ├── job.ts
│       │   │   ├── options/
│       │   │   │   ├── category.ts
│       │   │   │   ├── badges.ts
│       │   │   │   ├── queue.ts
│       │   │   │   ├── notifications.ts
│       │   │   │   ├── attachments.ts
│       │   │   │   ├── notes.ts
│       │   │   │   └── additionalOptions.ts
│       │   │   └── index.ts
│       │   └── update/
│       │       ├── jobSelection.ts
│       │       ├── fields.ts
│       │       ├── options.ts
│       │       └── index.ts
│       └── operations/
│           ├── create/
│           │   ├── orchestrator.ts
│           │   ├── inputProcessor.ts
│           │   ├── contactLookup.ts
│           │   ├── clientLookup.ts
│           │   ├── clientCreate.ts
│           │   ├── jobCreate.ts
│           │   ├── categoryAssign.ts
│           │   ├── queueAssign.ts
│           │   ├── notifications.ts
│           │   └── index.ts
│           ├── update/
│           │   ├── jobUpdate.ts
│           │   └── index.ts
│           └── shared/
│               ├── attachmentsUpload.ts
│               ├── badgesAssign.ts
│               ├── notesCreate.ts
│               └── index.ts
├── package.json
├── tsconfig.json
└── README.md
```

---

## License

MIT

---

## Author

Trade Magnet - [www.trademagnet.com.au](https://www.trademagnet.com.au)

---

## Support

For issues and feature requests, please open an issue on GitHub.
