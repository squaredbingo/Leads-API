import { z } from "zod";
import { AppError } from "@/lib/errors";
import { parseCanadianPhone } from "./phone.js";
import { LEAD_STATUSES } from "./transitions.js";

export const LEAD_SOURCES = [
  "website",
  "instagram",
  "facebook",
  "phone",
  "referral",
];

const MAX_BUDGET = 1_000_000_000;
const BUDGET_STRING_REGEX = /^\$?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})$/;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;

/**
 * Checks whether a route `:id` parameter is a syntactically valid UUID.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidUuid(value) {
  return typeof value === "string" && UUID_REGEX.test(value);
}

/**
 * Parses an optional CAD budget field.
 * Accepts non-negative numbers and cleanly formatted strings like `"$850,000"` or `"850000.50"`.
 * Rejects ambiguous shorthand like `"850k"`, negative values, and malformed grouping like `"$850,00"`.
 * Treats empty/whitespace-only strings as `null`.
 *
 * @param {unknown} value
 * @returns {{ ok: true, value: number | null } | { ok: false, reason: string }}
 */
export function parseBudget(value) {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0 || value > MAX_BUDGET) {
      return {
        ok: false,
        reason: `Budget must be a non-negative number up to ${MAX_BUDGET}.`,
      };
    }
    return { ok: true, value: Math.round(value * 100) / 100 };
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") {
      return { ok: true, value: null };
    }

    if (!BUDGET_STRING_REGEX.test(trimmed)) {
      return {
        ok: false,
        reason: "Budget must be a non-negative number or currency string like '$850,000'.",
      };
    }

    const cleaned = trimmed.replace(/[$,\s]/g, "");
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_BUDGET) {
      return {
        ok: false,
        reason: `Budget must be a non-negative number up to ${MAX_BUDGET}.`,
      };
    }

    return { ok: true, value: Math.round(parsed * 100) / 100 };
  }

  return {
    ok: false,
    reason: "Budget must be a number or numeric currency string.",
  };
}

/**
 * Converts empty/whitespace-only optional strings to `null`, otherwise trims.
 *
 * @param {unknown} val
 * @returns {unknown}
 */
function emptyStringToNull(val) {
  if (val === undefined || val === null) {
    return null;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    return trimmed === "" ? null : trimmed;
  }
  return val;
}

const optionalEmailSchema = z.preprocess(
  (val) => {
    const normalized = emptyStringToNull(val);
    return typeof normalized === "string" ? normalized.toLowerCase() : normalized;
  },
  z
    .string()
    .max(254, "Email must be 254 characters or fewer.")
    .email("Email must be a valid email address.")
    .nullable()
);

const optionalLookingForSchema = z.preprocess(
  emptyStringToNull,
  z
    .string()
    .max(500, "looking_for must be 500 characters or fewer.")
    .nullable()
);

const sourceSchema = z.preprocess(
  (val) => (typeof val === "string" ? val.trim().toLowerCase() : val),
  z.enum(LEAD_SOURCES, {
    errorMap: () => ({
      message: `source must be one of: ${LEAD_SOURCES.join(", ")}.`,
    }),
  })
);

const statusSchema = z.preprocess(
  (val) => (typeof val === "string" ? val.trim().toLowerCase() : val),
  z.enum(LEAD_STATUSES, {
    errorMap: () => ({
      message: `status must be one of: ${LEAD_STATUSES.join(", ")}.`,
    }),
  })
);

const createLeadSchema = z
  .object({
    name: z
      .string({ required_error: "name is required.", invalid_type_error: "name must be a string." })
      .trim()
      .min(1, "name is required.")
      .max(200, "name must be 200 characters or fewer."),
    phone: z
      .string({ required_error: "phone is required.", invalid_type_error: "phone must be a string." })
      .superRefine((val, ctx) => {
        const result = parseCanadianPhone(val);
        if (!result.ok) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: result.reason,
          });
        }
      }),
    email: optionalEmailSchema.optional().default(null),
    source: sourceSchema,
    budget: z
      .any()
      .optional()
      .transform((val, ctx) => {
        const parsed = parseBudget(val);
        if (!parsed.ok) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: parsed.reason,
          });
          return z.NEVER;
        }
        return parsed.value;
      }),
    looking_for: optionalLookingForSchema.optional().default(null),
  })
  .strict();

const patchLeadSchema = z
  .object({
    status: statusSchema.optional(),
    note: z
      .string({ invalid_type_error: "note must be a string." })
      .trim()
      .min(1, "note cannot be empty.")
      .max(2000, "note must be 2000 characters or fewer.")
      .optional(),
  })
  .strict()
  .refine((data) => data.status !== undefined || data.note !== undefined, {
    message: "Provide at least one of 'status' or 'note'.",
  });

/**
 * Formats Zod validation issues into a clean field error array.
 *
 * @param {import("zod").ZodError} zodError
 * @returns {Array<{ field: string, message: string }>}
 */
function formatZodIssues(zodError) {
  return zodError.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join(".") : "_root",
    message: issue.message,
  }));
}

/**
 * Validates and normalizes a `POST /api/leads` request body.
 *
 * @param {unknown} body
 * @returns {{ name: string, phone_e164: string, raw_phone: string, email: string | null, source: string, budget: number | null, looking_for: string | null }}
 */
export function validateCreateLeadInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }

  const result = createLeadSchema.safeParse(body);
  if (!result.success) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Invalid lead payload.",
      formatZodIssues(result.error)
    );
  }

  const phoneResult = parseCanadianPhone(result.data.phone);
  if (!phoneResult.ok) {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid phone number.", [
      { field: "phone", message: phoneResult.reason },
    ]);
  }

  return {
    name: result.data.name,
    phone_e164: phoneResult.phone_e164,
    raw_phone: phoneResult.raw_phone,
    email: result.data.email,
    source: result.data.source,
    budget: result.data.budget,
    looking_for: result.data.looking_for,
  };
}

/**
 * Validates a `PATCH /api/leads/:id` request body.
 *
 * @param {unknown} body
 * @returns {{ status?: string, note?: string }}
 */
export function validatePatchLeadInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }

  const result = patchLeadSchema.safeParse(body);
  if (!result.success) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Invalid update payload.",
      formatZodIssues(result.error)
    );
  }

  return result.data;
}

/**
 * Encodes a `(created_at, id)` tuple into an opaque base64url pagination cursor
 * without truncating Postgres microsecond timestamp precision.
 *
 * @param {{ created_at: string, id: string }} tuple
 * @returns {string}
 */
export function encodeCursor(tuple) {
  return Buffer.from(
    JSON.stringify({ created_at: tuple.created_at, id: tuple.id }),
    "utf8"
  ).toString("base64url");
}

/**
 * Decodes and strictly validates an opaque pagination cursor before DB use.
 *
 * @param {string} cursor
 * @returns {{ created_at: string, id: string }}
 */
export function decodeCursor(cursor) {
  if (typeof cursor !== "string" || !cursor || !BASE64URL_REGEX.test(cursor)) {
    throw new AppError(400, "INVALID_CURSOR", "Pagination cursor is malformed.");
  }

  let parsed;
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    parsed = JSON.parse(raw);
  } catch {
    throw new AppError(400, "INVALID_CURSOR", "Pagination cursor is malformed.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AppError(400, "INVALID_CURSOR", "Pagination cursor is malformed.");
  }

  const keys = Object.keys(parsed);
  if (keys.length !== 2 || !keys.includes("created_at") || !keys.includes("id")) {
    throw new AppError(400, "INVALID_CURSOR", "Pagination cursor is malformed.");
  }

  const { created_at: createdAt, id } = parsed;

  if (
    typeof createdAt !== "string" ||
    !ISO_TIMESTAMP_REGEX.test(createdAt) ||
    !Number.isFinite(Date.parse(createdAt)) ||
    !isValidUuid(id)
  ) {
    throw new AppError(400, "INVALID_CURSOR", "Pagination cursor is malformed.");
  }

  return { created_at: createdAt, id };
}

/**
 * Validates `GET /api/leads` query parameters (`status`, `source`, `limit`, `cursor`).
 *
 * @param {URLSearchParams} searchParams
 * @returns {{ status: string | null, source: string | null, limit: number, cursor: { created_at: string, id: string } | null }}
 */
export function validateListLeadsQuery(searchParams) {
  const allowedParams = new Set(["status", "source", "limit", "cursor"]);
  for (const key of searchParams.keys()) {
    if (!allowedParams.has(key)) {
      throw new AppError(400, "VALIDATION_ERROR", `Unsupported query parameter '${key}'.`, [
        { field: key, message: "Unsupported query parameter." },
      ]);
    }
  }

  const rawStatus = searchParams.get("status");
  let status = null;
  if (rawStatus !== null && rawStatus.trim() !== "") {
    const parsedStatus = statusSchema.safeParse(rawStatus);
    if (!parsedStatus.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid status filter.", [
        { field: "status", message: `status must be one of: ${LEAD_STATUSES.join(", ")}.` },
      ]);
    }
    status = parsedStatus.data;
  } else if (rawStatus !== null && rawStatus.trim() === "") {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid status filter.", [
      { field: "status", message: "status cannot be empty." },
    ]);
  }

  const rawSource = searchParams.get("source");
  let source = null;
  if (rawSource !== null && rawSource.trim() !== "") {
    const parsedSource = sourceSchema.safeParse(rawSource);
    if (!parsedSource.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid source filter.", [
        { field: "source", message: `source must be one of: ${LEAD_SOURCES.join(", ")}.` },
      ]);
    }
    source = parsedSource.data;
  } else if (rawSource !== null && rawSource.trim() === "") {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid source filter.", [
      { field: "source", message: "source cannot be empty." },
    ]);
  }

  const rawLimit = searchParams.get("limit");
  let limit = 20;
  if (rawLimit !== null) {
    if (!/^\d+$/.test(rawLimit.trim())) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid limit parameter.", [
        { field: "limit", message: "limit must be an integer between 1 and 100." },
      ]);
    }
    const parsedLimit = Number(rawLimit.trim());
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid limit parameter.", [
        { field: "limit", message: "limit must be an integer between 1 and 100." },
      ]);
    }
    limit = parsedLimit;
  }

  const rawCursor = searchParams.get("cursor");
  let cursor = null;
  if (rawCursor !== null) {
    cursor = decodeCursor(rawCursor);
  }

  return { status, source, limit, cursor };
}
