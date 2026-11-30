import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import {
  handleCreateLead,
  handleGetLeadById,
  handleListLeads,
  handlePatchLeadById,
} from "@/lib/leads/handlers";

const VALID_KEY = "unit-test-api-key";
const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";
const ORIGINAL_API_KEY = process.env.API_KEY;

beforeEach(() => {
  process.env.API_KEY = VALID_KEY;
});

afterEach(() => {
  if (ORIGINAL_API_KEY === undefined) {
    delete process.env.API_KEY;
  } else {
    process.env.API_KEY = ORIGINAL_API_KEY;
  }
});

describe("route handlers (mocked service)", () => {
  it("returns 401 with standard error shape when x-api-key is missing", async () => {
    const req = new Request("http://localhost/api/leads", { method: "GET" });
    const res = await handleListLeads(req);
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body).toEqual({
      error: {
        code: "UNAUTHORIZED",
        message: "Invalid or missing API key.",
        details: null,
      },
    });
  });

  it("returns 400 INVALID_JSON on malformed JSON in POST and PATCH", async () => {
    const postReq = new Request("http://localhost/api/leads", {
      method: "POST",
      headers: { "x-api-key": VALID_KEY, "content-type": "application/json" },
      body: "{ bad json",
    });
    const postRes = await handleCreateLead(postReq);
    const postBody = await postRes.json();

    expect(postRes.status).toBe(400);
    expect(postBody.error.code).toBe("INVALID_JSON");

    const patchReq = new Request(`http://localhost/api/leads/${VALID_UUID}`, {
      method: "PATCH",
      headers: { "x-api-key": VALID_KEY, "content-type": "application/json" },
      body: "{ bad json",
    });
    const patchRes = await handlePatchLeadById(patchReq, {
      params: Promise.resolve({ id: VALID_UUID }),
    });
    const patchBody = await patchRes.json();

    expect(patchRes.status).toBe(400);
    expect(patchBody.error.code).toBe("INVALID_JSON");
  });

  it("returns 201 for new lead and 200 for duplicate lead", async () => {
    const lead = {
      id: VALID_UUID,
      name: "Jordan Lee",
      phone_e164: "+14165550199",
      raw_phone: "(416) 555-0199",
      email: null,
      source: "website",
      budget: 850000,
      looking_for: null,
      status: "new",
      created_at: "2026-11-30T10:00:00.123456+00:00",
      updated_at: "2026-11-30T10:00:00.123456+00:00",
    };

    const createReq = () =>
      new Request("http://localhost/api/leads", {
        method: "POST",
        headers: { "x-api-key": VALID_KEY, "content-type": "application/json" },
        body: JSON.stringify({
          name: "Jordan Lee",
          phone: "(416) 555-0199",
          source: "website",
          budget: "$850,000",
        }),
      });

    const res201 = await handleCreateLead(createReq(), {
      createOrDedupeLead: vi.fn().mockResolvedValue({ lead, duplicate: false }),
    });
    expect(res201.status).toBe(201);
    expect(await res201.json()).toEqual({ lead, duplicate: false });

    const res200 = await handleCreateLead(createReq(), {
      createOrDedupeLead: vi.fn().mockResolvedValue({ lead, duplicate: true }),
    });
    expect(res200.status).toBe(200);
    expect(await res200.json()).toEqual({ lead, duplicate: true });
  });

  it("returns 404 for malformed UUID without calling service, and 404 for unknown UUID", async () => {
    const getSpy = vi.fn().mockRejectedValue(new AppError(404, "NOT_FOUND", "Lead not found."));

    const badIdRes = await handleGetLeadById(
      new Request("http://localhost/api/leads/not-a-uuid", {
        headers: { "x-api-key": VALID_KEY },
      }),
      { params: Promise.resolve({ id: "not-a-uuid" }) },
      { getLeadById: getSpy }
    );
    expect(badIdRes.status).toBe(404);
    expect(getSpy).not.toHaveBeenCalled();

    const missingIdRes = await handleGetLeadById(
      new Request(`http://localhost/api/leads/${VALID_UUID}`, {
        headers: { "x-api-key": VALID_KEY },
      }),
      { params: Promise.resolve({ id: VALID_UUID }) },
      { getLeadById: getSpy }
    );
    expect(missingIdRes.status).toBe(404);
    expect((await missingIdRes.json()).error.code).toBe("NOT_FOUND");
  });

  it("returns 409 on invalid status transition and 500 with no internal details on unexpected errors", async () => {
    const req409 = new Request(`http://localhost/api/leads/${VALID_UUID}`, {
      method: "PATCH",
      headers: { "x-api-key": VALID_KEY, "content-type": "application/json" },
      body: JSON.stringify({ status: "closed_won" }),
    });

    const res409 = await handlePatchLeadById(
      req409,
      { params: Promise.resolve({ id: VALID_UUID }) },
      {
        updateLeadStatusAndNote: vi
          .fn()
          .mockRejectedValue(
            new AppError(409, "INVALID_TRANSITION", "Cannot transition lead.", {
              from: "new",
              to: "closed_won",
            })
          ),
      }
    );
    expect(res409.status).toBe(409);
    expect((await res409.json()).error.code).toBe("INVALID_TRANSITION");

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res500 = await handleListLeads(
      new Request("http://localhost/api/leads", {
        headers: { "x-api-key": VALID_KEY },
      }),
      {
        listLeads: vi
          .fn()
          .mockRejectedValue(new Error("SENSITIVE_DB_CONNECTION_STRING_LEAK")),
      }
    );
    const body500 = await res500.json();
    consoleSpy.mockRestore();

    expect(res500.status).toBe(500);
    expect(body500).toEqual({
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred.",
        details: null,
      },
    });
    expect(JSON.stringify(body500)).not.toContain("SENSITIVE_DB_CONNECTION_STRING_LEAK");
  });
});
