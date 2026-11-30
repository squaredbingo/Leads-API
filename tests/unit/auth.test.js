import { afterEach, describe, expect, it } from "vitest";
import { requireApiKey } from "@/lib/auth";
import { AppError } from "@/lib/errors";

const ORIGINAL_API_KEY = process.env.API_KEY;

afterEach(() => {
  if (ORIGINAL_API_KEY === undefined) {
    delete process.env.API_KEY;
  } else {
    process.env.API_KEY = ORIGINAL_API_KEY;
  }
});

function makeRequest(apiKey) {
  const headers = new Headers();
  if (apiKey !== undefined) {
    headers.set("x-api-key", apiKey);
  }
  return new Request("http://localhost/api/leads", { headers });
}

describe("requireApiKey", () => {
  it("fails closed with 401 when API_KEY env var is missing or blank", () => {
    delete process.env.API_KEY;
    expect(() => requireApiKey(makeRequest("any-key"))).toThrowError(AppError);

    process.env.API_KEY = "   ";
    try {
      requireApiKey(makeRequest("any-key"));
      expect.unreachable("Expected 401 when API_KEY is whitespace");
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect(err.status).toBe(401);
      expect(err.code).toBe("UNAUTHORIZED");
    }
  });

  it("rejects missing or wrong x-api-key header with 401", () => {
    process.env.API_KEY = "super-secret-test-key";

    for (const candidate of [undefined, "", "wrong", "super-secret-test-kex"]) {
      try {
        requireApiKey(makeRequest(candidate));
        expect.unreachable("Expected 401");
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect(err.status).toBe(401);
        expect(err.code).toBe("UNAUTHORIZED");
      }
    }
  });

  it("accepts a matching x-api-key header", () => {
    process.env.API_KEY = "super-secret-test-key";
    expect(() => requireApiKey(makeRequest("super-secret-test-key"))).not.toThrow();
  });
});
