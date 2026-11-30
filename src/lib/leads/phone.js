import { parsePhoneNumberFromString } from "libphonenumber-js";

const NANP_TOLL_FREE_CODES = new Set([
  "800",
  "888",
  "877",
  "866",
  "855",
  "844",
  "833",
]);

/**
 * Parses and validates a messy phone string as a Canadian geographic phone number.
 * - Accepts common formats like `(416) 555-0199`, `905.555.0123`, `+1 647-555-0199`,
 *   or numbers with extensions like `416-555-0123 ext 402`.
 * - Rejects US numbers, international non-CA numbers, and NANP toll-free numbers.
 * - Normalizes to base E.164 (`+1XXXXXXXXXX`) while keeping the trimmed raw input.
 *
 * @param {unknown} input
 * @returns {{ ok: true, phone_e164: string, raw_phone: string, extension: string | null } | { ok: false, reason: string }}
 */
export function parseCanadianPhone(input) {
  if (typeof input !== "string") {
    return { ok: false, reason: "Phone number must be a string." };
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, reason: "Phone number is required." };
  }

  if (trimmed.length > 50) {
    return { ok: false, reason: "Phone number must be 50 characters or fewer." };
  }

  const parsed = parsePhoneNumberFromString(trimmed, "CA");
  if (!parsed || !parsed.isValid()) {
    return { ok: false, reason: "Phone number must be a valid Canadian phone number." };
  }

  const areaCode = parsed.nationalNumber.slice(0, 3);
  if (NANP_TOLL_FREE_CODES.has(areaCode)) {
    return { ok: false, reason: "Toll-free numbers are not accepted; provide a Canadian local number." };
  }

  if (parsed.country !== "CA") {
    return { ok: false, reason: "Only Canadian phone numbers (+1 CA area codes) are accepted." };
  }

  return {
    ok: true,
    phone_e164: parsed.number,
    raw_phone: trimmed,
    extension: parsed.ext ?? null,
  };
}
