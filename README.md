# Real Estate Leads API

![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=next.js)
![JavaScript](https://img.shields.io/badge/JavaScript-ESM-F7DF1E?logo=javascript&logoColor=black)
![Supabase](https://img.shields.io/badge/Supabase-Postgres-3ECF8E?logo=supabase&logoColor=white)
![Zod](https://img.shields.io/badge/Validation-Zod-3E67B1)
![Vitest](https://img.shields.io/badge/Tests-Vitest-6E9F18?logo=vitest&logoColor=white)
![Vercel](https://img.shields.io/badge/Deploy-Vercel-000000?logo=vercel)

A production-minded REST API for capturing, deduplicating, and managing Greater Toronto Area (GTA) real estate leads from multiple channels (`website`, `instagram`, `facebook`, `phone`, `referral`).

**Live Base URL:** https://leads-api-beryl.vercel.app *(requires `x-api-key` header on `/api/leads*`)*

---

## Endpoints at a Glance

| Method | Endpoint | Purpose | Auth |
| --- | --- | --- | --- |
| `GET` | `/` | Service health/info descriptor | Public |
| `POST` | `/api/leads` | Create a lead or merge an open duplicate | `x-api-key` |
| `GET` | `/api/leads` | List leads with `status`/`source` filters & cursor pagination | `x-api-key` |
| `GET` | `/api/leads/:id` | Fetch a single lead and its chronological notes | `x-api-key` |
| `PATCH` | `/api/leads/:id` | Update status and/or append a note atomically | `x-api-key` |

---

## Tech Stack

- **Runtime & Framework:** Next.js 15 App Router (`route.js`), JavaScript (ES modules)
- **Database:** Supabase (Postgres) with RLS, triggers, partial unique indexes, and atomic PL/pgSQL functions
- **Validation & Parsing:** `zod` + `libphonenumber-js`
- **Testing:** `vitest` (unit suite + real Postgres integration suite)
- **Hosting:** Vercel (free tier)

---

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables:**
   Copy `.env.example` to `.env.local` and generate a strong `API_KEY`:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   Fill `.env.local`:
   ```dotenv
   API_KEY=your-generated-64-char-hex-key
   SUPABASE_URL=https://your-project-ref.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=your-supabase-secret-or-service-role-key
   ```
   *(Use the base Supabase URL without `/rest/v1/`. Never commit `.env.local` or use `NEXT_PUBLIC_`.)*
3. **Run the SQL migration:**
   Paste [`supabase/migrations/0001_init_leads.sql`](supabase/migrations/0001_init_leads.sql) into your Supabase **SQL Editor** and run it.
4. **Start the local dev server:**
   ```bash
   npm run dev
   ```
   Local dev URL: `http://localhost:3000` *(production is live at https://leads-api-beryl.vercel.app)*.

---

## Running Tests

All automated tests run with **Vitest**. The suite goes beyond happy paths—covering malformed JSON, missing/wrong API keys, fail-closed auth when `API_KEY` is unset, US/toll-free phone rejection, ambiguous budgets (`"850k"`), unknown fields, all 25 status transition pairs, tampered pagination cursors, `404` malformed UUIDs, `500` error sanitization, and concurrent database race conditions.

```bash
npm test                  # Unit tests only (no database or .env required)
npm run test:integration  # Integration tests against a separate Supabase test DB
npm run test:all          # Runs both unit and integration suites
```

### 1. Unit Tests (No Database Required — 5 files, 27 tests)
Run immediately after `npm install`:
```bash
npm test
```
Covers:
- [`tests/unit/phone.test.js`](tests/unit/phone.test.js): messy Canadian formats, extensions, US rejection, toll-free rejection, invalid strings
- [`tests/unit/validation.test.js`](tests/unit/validation.test.js): trimming, lowercasing, empty strings → `null`, `.strict()` unknown-key rejection, CAD budget parsing, microsecond-safe cursor encoding/decoding, filter bounds
- [`tests/unit/transitions.test.js`](tests/unit/transitions.test.js): exhaustive 5×5 matrix of allowed, same-status, and blocked transitions
- [`tests/unit/auth.test.js`](tests/unit/auth.test.js): missing server `API_KEY` fail-closed (`401`), missing/wrong header (`401`), valid key
- [`tests/unit/routes.test.js`](tests/unit/routes.test.js): `201` vs `200` duplicate status codes, `400` malformed JSON, `404` malformed/missing UUID, `409` invalid transition, `500` leak-free error envelope

### 2. Integration Tests (Separate Supabase Test Project)
*(If `TEST_SUPABASE_URL` and `TEST_SUPABASE_SERVICE_ROLE_KEY` are not set, this suite skips cleanly so `npm run test:all` never fails accidentally.)*

1. Create a second free Supabase project (`leads-api-test`) and run [`supabase/migrations/0001_init_leads.sql`](supabase/migrations/0001_init_leads.sql) in its SQL Editor.
2. Add `TEST_SUPABASE_URL` and `TEST_SUPABASE_SERVICE_ROLE_KEY` to `.env.local`.
3. Run:
   ```bash
   npm run test:integration
   ```
   Verifies real Postgres duplicate merging, 5-way concurrent `POST` deduplication, reopening after close, atomic `409` rollback when status+note fail together, concurrent `PATCH` serialization, `updated_at` trigger on notes, and cursor pagination across pages.

---

## Authentication & Error Format

Every `/api/leads*` request must send `x-api-key`. Keys are hashed with SHA-256 and compared via `crypto.timingSafeEqual` (failing closed with `401` if `API_KEY` is missing).

All errors share one JSON shape:
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid lead payload.",
    "details": [{ "field": "budget", "message": "Budget must be a non-negative number or currency string like '$850,000'." }]
  }
}
```

| Status | Code | When |
| --- | --- | --- |
| `400` | `INVALID_JSON` / `VALIDATION_ERROR` / `INVALID_CURSOR` | Malformed JSON, bad fields/types, unknown keys, bad filter or cursor |
| `401` | `UNAUTHORIZED` | Missing/invalid `x-api-key` or missing server `API_KEY` |
| `404` | `NOT_FOUND` | Unknown UUID or syntactically invalid `:id` |
| `409` | `INVALID_TRANSITION` | Disallowed status transition |
| `500` | `INTERNAL_ERROR` | Unexpected server/DB error (no internal details returned) |

---

## API Examples

### `POST /api/leads` — Create or Deduplicate
Request:
```json
{
  "name": "Priya Patel",
  "phone": "(416) 555-0199",
  "email": "Priya@Example.com",
  "source": "Instagram",
  "budget": "$850,000",
  "looking_for": "3-bed detached in Brampton"
}
```
Response (`201 Created` on new lead; `200 OK` with `"duplicate": true` on repeat open lead):
```json
{
  "lead": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "name": "Priya Patel",
    "phone_e164": "+14165550199",
    "raw_phone": "(416) 555-0199",
    "email": "priya@example.com",
    "source": "instagram",
    "budget": 850000,
    "looking_for": "3-bed detached in Brampton",
    "status": "new",
    "created_at": "2026-11-30T10:15:30.123456+00:00",
    "updated_at": "2026-11-30T10:15:30.123456+00:00"
  },
  "duplicate": false
}
```

### `GET /api/leads?status=new&source=instagram&limit=20` — List Leads
Response (`200 OK`):
```json
{
  "leads": [
    {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "name": "Priya Patel",
      "phone_e164": "+14165550199",
      "raw_phone": "(416) 555-0199",
      "email": "priya@example.com",
      "source": "instagram",
      "budget": 850000,
      "looking_for": "3-bed detached in Brampton",
      "status": "new",
      "created_at": "2026-11-30T10:15:30.123456+00:00",
      "updated_at": "2026-11-30T10:15:30.123456+00:00"
    }
  ],
  "pagination": {
    "limit": 20,
    "next_cursor": "eyJjcmVhdGVkX2F0IjoiMjAyNi0xMS0zMFQxMDoxNTozMC4xMjM0NTYrMDA6MDAiLCJpZCI6IjU1MGU4NDAwLWUyOWItNDFkNC1hNzE2LTQ0NjY1NTQ0MDAwMCJ9",
    "has_more": false
  }
}
```

### `GET /api/leads/:id` — Single Lead + Notes
Response (`200 OK`):
```json
{
  "lead": { "id": "550e8400-e29b-41d4-a716-446655440000", "status": "contacted", "...": "..." },
  "notes": [
    {
      "id": "8a1c3f10-3c4a-4e22-9f44-9b1f2c3d4e5f",
      "lead_id": "550e8400-e29b-41d4-a716-446655440000",
      "body": "Booked showing for Saturday 2pm",
      "created_at": "2026-11-30T10:20:00.000000+00:00"
    }
  ]
}
```

### `PATCH /api/leads/:id` — Update Status and/or Add Note
Request:
```json
{
  "status": "contacted",
  "note": "Booked showing for Saturday 2pm"
}
```
Response (`200 OK`):
```json
{
  "lead": { "id": "550e8400-e29b-41d4-a716-446655440000", "status": "contacted", "...": "..." },
  "note": {
    "id": "8a1c3f10-3c4a-4e22-9f44-9b1f2c3d4e5f",
    "lead_id": "550e8400-e29b-41d4-a716-446655440000",
    "body": "Booked showing for Saturday 2pm",
    "created_at": "2026-11-30T10:20:00.000000+00:00"
  }
}
```

---

## Assumptions & Design Decisions

- **Canadian Phone Handling:** Parsed via `libphonenumber-js` (`CA`). US numbers (`+1 212...`) and NANP toll-free numbers (`800/888/877/...`) are rejected (`400`). Extensions (e.g., `ext 402`) are accepted, deduplicated on base E.164 (`+1XXXXXXXXXX`), and preserved verbatim in `raw_phone`.
- **Duplicates:** One open lead per `phone_e164` enforced by partial unique index `idx_leads_open_phone_unique` (`WHERE status NOT IN ('closed_won', 'closed_lost')`) and serialized inside `create_or_dedupe_lead` with `pg_advisory_xact_lock`. Repeat open submissions return `200` (`duplicate: true`), fill `null` optional fields only without overwriting existing values, log every attempt in `lead_submissions`, and bump `updated_at` only if an empty field was filled. Closed leads allow a new `201` lead.
- **Status Transitions:** `new → contacted | closed_lost`, `contacted → qualified | closed_lost`, `qualified → closed_won | closed_lost`; `closed_won` and `closed_lost` are final. Same-status `PATCH` is a `200` no-op. `update_lead_status_and_note` locks the row (`FOR UPDATE`) so concurrent updates serialize and status + note succeed or fail atomically. Adding a note bumps `leads.updated_at` via an `AFTER INSERT` trigger.
- **Pagination:** Keyset cursor on `(created_at DESC, id DESC)` (default `20`, max `100`) backed by composite indexes matching `(status, source)` filters. Keeps exact Postgres microsecond timestamp strings instead of converting through JS `Date`. Invalid filters or cursors return `400`.
- **Database Security:** RLS is enabled on all tables with zero public policies; function `EXECUTE` rights are revoked from `PUBLIC`, `anon`, and `authenticated` and granted only to `service_role`.

---

## AI Usage

- Used an AI coding assistant to help design the database schema, validation rules, route handlers, and tests.
- **What the AI got wrong (and how it was fixed):**
  1. **Next.js App Router `route.js` export restriction:** The AI initially exported testable handler helpers (`handleCreateLead`, `handleListLeads`, etc.) directly from `src/app/api/leads/route.js` and `src/app/api/leads/[id]/route.js`. In Next.js App Router, `route.js` files may only export HTTP verb handlers (`GET`, `POST`, `PATCH`) and route segment config (`runtime`, `dynamic`), which fails `next build`. Those helpers were moved into [`src/lib/leads/handlers.js`](src/lib/leads/handlers.js).
  2. **`libphonenumber-js` NANP (`+1`) country-code trap:** Passing `'CA'` to `parsePhoneNumberFromString(input, 'CA')` still marks US numbers (`212-555-0199`) and NANP toll-free numbers (`1-800-555-0199`) as `isValid() === true` (with `country === 'US'`). Relying on `isValid()` alone would silently accept non-Canadian numbers, so [`src/lib/leads/phone.js`](src/lib/leads/phone.js) explicitly enforces `parsed.country === 'CA'` and rejects NANP toll-free area codes (`800`, `888`, `877`, etc.).
