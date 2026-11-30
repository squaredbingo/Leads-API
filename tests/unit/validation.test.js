import { describe, expect, it } from "vitest";
import {
  decodeCursor,
  encodeCursor,
  isValidUuid,
  parseBudget,
  validateCreateLeadInput,
  validateListLeadsQuery,
  validatePatchLeadInput,
} from "@/lib/leads/validation";

describe("parseBudget", () => {
  it("accepts non-negative numbers and currency-formatted strings", () => {
    expect(parseBudget(undefined)).toEqual({ ok: true, value: null });
    expect(parseBudget(null)).toEqual({ ok: true, value: null });
    expect(parseBudget("   ")).toEqual({ ok: true, value: null });
    expect(parseBudget(0)).toEqual({ ok: true, value: 0 });
    expect(parseBudget("0")).toEqual({ ok: true, value: 0 });
    expect(parseBudget(850000)).toEqual({ ok: true, value: 850000 });
    expect(parseBudget("$850,000")).toEqual({ ok: true, value: 850000 });
    expect(parseBudget(" $1,250,000.50 ")).toEqual({ ok: true, value: 1250000.5 });
    expect(parseBudget("850000")).toEqual({ ok: true, value: 850000 });
  });

  it("rejects ambiguous shorthand, negatives, malformed grouping, and non-numeric types", () => {
    for (const bad of ["850k", "$850K", "1.5M", "$850,00", "-500", -1, NaN, true, "CAD 850000", 2_000_000_000]) {
      expect(parseBudget(bad).ok).toBe(false);
    }
  });
});

describe("validateCreateLeadInput", () => {
  it("trims strings, lowercases email & source, and converts empty optionals to null", () => {
    const result = validateCreateLeadInput({
      name: "  Priya Patel  ",
      phone: " (416) 555-0199 ",
      email: "  PRIYA.PATEL@Example.COM ",
      source: "  INSTAGRAM ",
      budget: "$850,000",
      looking_for: "   ",
    });

    expect(result).toEqual({
      name: "Priya Patel",
      phone_e164: "+14165550199",
      raw_phone: "(416) 555-0199",
      email: "priya.patel@example.com",
      source: "instagram",
      budget: 850000,
      looking_for: null,
    });
  });

  it("treats empty email and empty budget strings as null", () => {
    const result = validateCreateLeadInput({
      name: "Alex Chen",
      phone: "905-555-0123",
      email: "   ",
      source: "website",
      budget: "",
      looking_for: "  2-bed condo near Square One  ",
    });

    expect(result.email).toBeNull();
    expect(result.budget).toBeNull();
    expect(result.looking_for).toBe("2-bed condo near Square One");
  });

  it("rejects unknown fields including client-supplied status and timestamps", () => {
    expect(() =>
      validateCreateLeadInput({
        name: "Alex Chen",
        phone: "905-555-0123",
        source: "website",
        status: "qualified",
      })
    ).toThrowError(/Invalid lead payload/);

    expect(() =>
      validateCreateLeadInput({
        name: "Alex Chen",
        phone: "905-555-0123",
        source: "website",
        created_at: "2026-01-01T00:00:00Z",
      })
    ).toThrowError(/Invalid lead payload/);
  });

  it("rejects invalid source, invalid email, and overly long strings", () => {
    expect(() =>
      validateCreateLeadInput({
        name: "Alex Chen",
        phone: "905-555-0123",
        source: "tiktok",
      })
    ).toThrow();

    expect(() =>
      validateCreateLeadInput({
        name: "Alex Chen",
        phone: "905-555-0123",
        source: "website",
        email: "not-an-email",
      })
    ).toThrow();

    expect(() =>
      validateCreateLeadInput({
        name: "a".repeat(201),
        phone: "905-555-0123",
        source: "website",
      })
    ).toThrow();
  });
});

describe("validatePatchLeadInput", () => {
  it("accepts status, note, or both", () => {
    expect(validatePatchLeadInput({ status: "Contacted" })).toEqual({ status: "contacted" });
    expect(validatePatchLeadInput({ note: "  Left voicemail  " })).toEqual({
      note: "Left voicemail",
    });
    expect(validatePatchLeadInput({ status: "qualified", note: "Pre-approved" })).toEqual({
      status: "qualified",
      note: "Pre-approved",
    });
  });

  it("rejects empty body, whitespace-only note, and unknown fields", () => {
    expect(() => validatePatchLeadInput({})).toThrow();
    expect(() => validatePatchLeadInput({ note: "   " })).toThrow();
    expect(() => validatePatchLeadInput({ status: "contacted", extra: true })).toThrow();
  });
});

describe("cursor & list query validation", () => {
  it("preserves exact microsecond timestamp precision in cursor round-trip", () => {
    const original = {
      created_at: "2026-11-30T10:15:30.123456+00:00",
      id: "550e8400-e29b-41d4-a716-446655440000",
    };

    const token = encodeCursor(original);
    const decoded = decodeCursor(token);

    expect(decoded).toEqual(original);
    expect(decoded.created_at).toContain(".123456");
  });

  it("rejects tampered or malformed cursors", () => {
    const badTokens = [
      "",
      "not!valid!base64",
      Buffer.from("not-json").toString("base64url"),
      Buffer.from(JSON.stringify({ created_at: "2026-11-30T10:15:30Z" })).toString("base64url"),
      Buffer.from(
        JSON.stringify({
          created_at: "not-a-date",
          id: "550e8400-e29b-41d4-a716-446655440000",
        })
      ).toString("base64url"),
      Buffer.from(
        JSON.stringify({
          created_at: "2026-11-30T10:15:30.123456Z",
          id: "bad-uuid",
        })
      ).toString("base64url"),
    ];

    for (const token of badTokens) {
      expect(() => decodeCursor(token)).toThrow();
    }
  });

  it("validates limit bounds (default 20, max 100) and status/source filters", () => {
    expect(validateListLeadsQuery(new URLSearchParams())).toEqual({
      status: null,
      source: null,
      limit: 20,
      cursor: null,
    });

    expect(
      validateListLeadsQuery(new URLSearchParams("status=NEW&source=Facebook&limit=100"))
    ).toEqual({
      status: "new",
      source: "facebook",
      limit: 100,
      cursor: null,
    });

    expect(() => validateListLeadsQuery(new URLSearchParams("limit=0"))).toThrow();
    expect(() => validateListLeadsQuery(new URLSearchParams("limit=101"))).toThrow();
    expect(() => validateListLeadsQuery(new URLSearchParams("limit=10.5"))).toThrow();
    expect(() => validateListLeadsQuery(new URLSearchParams("status=archived"))).toThrow();
    expect(() => validateListLeadsQuery(new URLSearchParams("source=tiktok"))).toThrow();
    expect(() => validateListLeadsQuery(new URLSearchParams("unknown=1"))).toThrow();
  });

  it("validates UUID strings", () => {
    expect(isValidUuid("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
    expect(isValidUuid("not-a-uuid")).toBe(false);
    expect(isValidUuid("")).toBe(false);
  });
});
