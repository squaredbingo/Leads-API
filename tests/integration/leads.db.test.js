import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import {
  createOrDedupeLead,
  getLeadById,
  listLeads,
  updateLeadStatusAndNote,
} from "@/lib/leads/service";
import { decodeCursor } from "@/lib/leads/validation";

/**
 * Loads `.env.local` if present so `npm run test:integration` works without extra flags.
 */
function loadEnvLocalIfPresent() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadEnvLocalIfPresent();

const TEST_URL = process.env.TEST_SUPABASE_URL?.trim();
const TEST_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY?.trim();
const HAS_TEST_DB = Boolean(TEST_URL && TEST_KEY);

const createdLeadIds = [];

const supabase = HAS_TEST_DB
  ? createClient(TEST_URL, TEST_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;

/**
 * Generates unique synthetic Canadian 416-555-XXXX phone numbers per test run.
 *
 * @param {number} suffix4
 * @returns {string}
 */
function syntheticCaPhone(suffix4) {
  const padded = String(suffix4).padStart(4, "0");
  return `416-555-${padded}`;
}

const describeIntegration = HAS_TEST_DB ? describe : describe.skip;

describeIntegration("Supabase Postgres integration tests", () => {
  afterAll(async () => {
    if (!supabase || createdLeadIds.length === 0) return;
    await supabase.from("leads").delete().in("id", createdLeadIds);
  });

  it("handles duplicate open leads (fill empty fields only, log history) and allows new lead after close", async () => {
    const raw1 = syntheticCaPhone(1101);
    const first = await createOrDedupeLead(
      {
        name: "Samira Khan",
        phone_e164: "+14165551101",
        raw_phone: raw1,
        email: null,
        source: "website",
        budget: null,
        looking_for: null,
      },
      { name: "Samira Khan", phone: raw1, source: "website" },
      { supabase }
    );

    expect(first.duplicate).toBe(false);
    expect(first.lead.status).toBe("new");
    createdLeadIds.push(first.lead.id);

    const dup = await createOrDedupeLead(
      {
        name: "Samira K.",
        phone_e164: "+14165551101",
        raw_phone: "+1 (416) 555-1101",
        email: "samira@example.com",
        source: "referral",
        budget: 925000,
        looking_for: "3-bed detached in Brampton",
      },
      {
        name: "Samira K.",
        phone: "+1 (416) 555-1101",
        email: "samira@example.com",
        source: "referral",
        budget: "$925,000",
        looking_for: "3-bed detached in Brampton",
      },
      { supabase }
    );

    expect(dup.duplicate).toBe(true);
    expect(dup.lead.id).toBe(first.lead.id);
    // Existing fields are never overwritten
    expect(dup.lead.name).toBe("Samira Khan");
    expect(dup.lead.source).toBe("website");
    // Empty fields are filled
    expect(dup.lead.email).toBe("samira@example.com");
    expect(dup.lead.budget).toBe(925000);
    expect(dup.lead.looking_for).toBe("3-bed detached in Brampton");

    // Verify 2 submission rows were recorded
    const { data: submissions } = await supabase
      .from("lead_submissions")
      .select("*")
      .eq("lead_id", first.lead.id)
      .order("created_at", { ascending: true });
    expect(submissions).toHaveLength(2);
    expect(submissions[0].is_duplicate).toBe(false);
    expect(submissions[1].is_duplicate).toBe(true);
    expect(submissions[1].source).toBe("referral");

    // Close the lead, then re-submit same phone -> should create a brand new lead
    await updateLeadStatusAndNote(first.lead.id, { status: "closed_lost" }, { supabase });

    const reopened = await createOrDedupeLead(
      {
        name: "Samira Khan",
        phone_e164: "+14165551101",
        raw_phone: raw1,
        email: null,
        source: "phone",
        budget: null,
        looking_for: null,
      },
      { name: "Samira Khan", phone: raw1, source: "phone" },
      { supabase }
    );

    expect(reopened.duplicate).toBe(false);
    expect(reopened.lead.id).not.toBe(first.lead.id);
    createdLeadIds.push(reopened.lead.id);
  });

  it("handles concurrent duplicate POST submissions atomically without 23505 errors", async () => {
    const raw = syntheticCaPhone(1202);
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        createOrDedupeLead(
          {
            name: `Concurrent Lead ${idx}`,
            phone_e164: "+14165551202",
            raw_phone: raw,
            email: idx === 2 ? "concurrent@example.com" : null,
            source: "instagram",
            budget: null,
            looking_for: null,
          },
          { name: `Concurrent Lead ${idx}`, phone: raw, source: "instagram" },
          { supabase }
        )
      )
    );

    const newCount = results.filter((r) => !r.duplicate).length;
    const dupCount = results.filter((r) => r.duplicate).length;
    const uniqueIds = new Set(results.map((r) => r.lead.id));

    expect(newCount).toBe(1);
    expect(dupCount).toBe(4);
    expect(uniqueIds.size).toBe(1);

    const [leadId] = [...uniqueIds];
    createdLeadIds.push(leadId);

    const { data: submissions } = await supabase
      .from("lead_submissions")
      .select("id")
      .eq("lead_id", leadId);
    expect(submissions).toHaveLength(5);
  });

  it("enforces status transitions atomically with notes, bumps updated_at, and serializes concurrent PATCHes", async () => {
    const raw = syntheticCaPhone(1303);
    const created = await createOrDedupeLead(
      {
        name: "Transition Tester",
        phone_e164: "+14165551303",
        raw_phone: raw,
        email: null,
        source: "facebook",
        budget: null,
        looking_for: null,
      },
      { name: "Transition Tester", phone: raw, source: "facebook" },
      { supabase }
    );
    const leadId = created.lead.id;
    createdLeadIds.push(leadId);

    // Blocked transition + note must fail atomically (409 and NO note inserted)
    await expect(
      updateLeadStatusAndNote(
        leadId,
        { status: "closed_won", note: "Should not be saved" },
        { supabase }
      )
    ).rejects.toMatchObject({ status: 409, code: "INVALID_TRANSITION" });

    const afterFailed = await getLeadById(leadId, { supabase });
    expect(afterFailed.notes).toHaveLength(0);
    expect(afterFailed.lead.status).toBe("new");

    // Concurrent PATCHes: new -> contacted vs new -> closed_lost (one wins, one gets 409)
    const outcomes = await Promise.allSettled([
      updateLeadStatusAndNote(leadId, { status: "contacted", note: "Called client" }, { supabase }),
      updateLeadStatusAndNote(leadId, { status: "closed_lost", note: "Wrong number" }, { supabase }),
    ]);

    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(AppError);
    expect(rejected[0].reason.status).toBe(409);

    // Note-only PATCH bumps updated_at
    const beforeNote = (await getLeadById(leadId, { supabase })).lead.updated_at;
    const noteRes = await updateLeadStatusAndNote(
      leadId,
      { note: "Follow-up scheduled" },
      { supabase }
    );
    expect(new Date(noteRes.lead.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(beforeNote).getTime()
    );
    expect(noteRes.lead.updated_at).not.toBe(beforeNote);
  });

  it("paginates cleanly with cursor and filters without skipping or duplicating rows", async () => {
    const batch = [];
    for (let i = 0; i < 4; i++) {
      const raw = syntheticCaPhone(1400 + i);
      const res = await createOrDedupeLead(
        {
          name: `Page Lead ${i}`,
          phone_e164: `+1416555${1400 + i}`,
          raw_phone: raw,
          email: null,
          source: "referral",
          budget: null,
          looking_for: null,
        },
        { name: `Page Lead ${i}`, phone: raw, source: "referral" },
        { supabase }
      );
      createdLeadIds.push(res.lead.id);
      batch.push(res.lead.id);
    }

    const page1 = await listLeads(
      { status: "new", source: "referral", limit: 2, cursor: null },
      { supabase }
    );
    expect(page1.leads).toHaveLength(2);
    expect(page1.pagination.has_more).toBe(true);
    expect(page1.pagination.next_cursor).toBeTruthy();

    const page2 = await listLeads(
      {
        status: "new",
        source: "referral",
        limit: 2,
        cursor: decodeCursor(page1.pagination.next_cursor),
      },
      { supabase }
    );
    expect(page2.leads.length).toBeGreaterThanOrEqual(2);

    const seenIds = new Set([...page1.leads, ...page2.leads].map((l) => l.id));
    expect(seenIds.size).toBe(page1.leads.length + page2.leads.length);
  });
});
