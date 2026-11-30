import { describe, expect, it } from "vitest";
import { parseCanadianPhone } from "@/lib/leads/phone";

describe("parseCanadianPhone", () => {
  it("normalizes messy Canadian phone formats to E.164 and preserves trimmed raw input", () => {
    const cases = [
      { input: "  (416) 555-0199 ", e164: "+14165550199", raw: "(416) 555-0199" },
      { input: "905.555.0123", e164: "+19055550123", raw: "905.555.0123" },
      { input: "+1 647-555-0199", e164: "+16475550199", raw: "+1 647-555-0199" },
      { input: "1-437-555-0199", e164: "+14375550199", raw: "1-437-555-0199" },
      { input: "2895550199", e164: "+12895550199", raw: "2895550199" },
    ];

    for (const testCase of cases) {
      const result = parseCanadianPhone(testCase.input);
      expect(result).toEqual({
        ok: true,
        phone_e164: testCase.e164,
        raw_phone: testCase.raw,
        extension: null,
      });
    }
  });

  it("accepts Canadian numbers with extensions, normalizing base E.164 and keeping raw_phone", () => {
    const result = parseCanadianPhone("416-555-0123 ext. 402");
    expect(result).toEqual({
      ok: true,
      phone_e164: "+14165550123",
      raw_phone: "416-555-0123 ext. 402",
      extension: "402",
    });
  });

  it("rejects US phone numbers", () => {
    expect(parseCanadianPhone("212-555-0199").ok).toBe(false);
    expect(parseCanadianPhone("+1 (310) 555-0199").ok).toBe(false);
  });

  it("rejects NANP toll-free numbers", () => {
    expect(parseCanadianPhone("1-800-555-0199").ok).toBe(false);
    expect(parseCanadianPhone("888-555-0199").ok).toBe(false);
    expect(parseCanadianPhone("877-555-0199").ok).toBe(false);
  });

  it("rejects non-Canadian international numbers and invalid values", () => {
    expect(parseCanadianPhone("+44 20 7946 0958").ok).toBe(false);
    expect(parseCanadianPhone("12345").ok).toBe(false);
    expect(parseCanadianPhone("   ").ok).toBe(false);
    expect(parseCanadianPhone(4165550199).ok).toBe(false);
    expect(parseCanadianPhone("1".repeat(51)).ok).toBe(false);
  });
});
