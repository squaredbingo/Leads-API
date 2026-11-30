import { AppError } from "@/lib/errors";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { encodeCursor } from "./validation.js";

/**
 * Normalizes a database lead row so numeric fields (like Postgres `numeric`)
 * always serialize cleanly as JS numbers or `null`.
 *
 * @param {Record<string, any>} row
 * @returns {Record<string, any>}
 */
function formatLead(row) {
  return {
    id: row.id,
    name: row.name,
    phone_e164: row.phone_e164,
    raw_phone: row.raw_phone,
    email: row.email ?? null,
    source: row.source,
    budget: row.budget === null || row.budget === undefined ? null : Number(row.budget),
    looking_for: row.looking_for ?? null,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * Atomically creates a new lead or merges empty fields into an existing open lead
 * sharing the same normalized Canadian phone number, logging every submission.
 *
 * @param {{ name: string, phone_e164: string, raw_phone: string, email: string | null, source: string, budget: number | null, looking_for: string | null }} input
 * @param {unknown} rawPayload
 * @param {{ supabase?: import("@supabase/supabase-js").SupabaseClient }} [deps]
 * @returns {Promise<{ lead: Record<string, any>, duplicate: boolean }>}
 */
export async function createOrDedupeLead(input, rawPayload, deps = {}) {
  const supabase = deps.supabase ?? getSupabaseAdmin();

  const { data, error } = await supabase.rpc("create_or_dedupe_lead", {
    p_name: input.name,
    p_phone_e164: input.phone_e164,
    p_raw_phone: input.raw_phone,
    p_email: input.email,
    p_source: input.source,
    p_budget: input.budget,
    p_looking_for: input.looking_for,
    p_payload: rawPayload,
  });

  if (error) {
    throw error;
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.lead) {
    throw new Error("create_or_dedupe_lead returned an unexpected empty result.");
  }

  return {
    lead: formatLead(row.lead),
    duplicate: Boolean(row.duplicate),
  };
}

/**
 * Lists leads using cursor-based keyset pagination on `(created_at DESC, id DESC)`.
 *
 * @param {{ status: string | null, source: string | null, limit: number, cursor: { created_at: string, id: string } | null }} filters
 * @param {{ supabase?: import("@supabase/supabase-js").SupabaseClient }} [deps]
 * @returns {Promise<{ leads: Array<Record<string, any>>, pagination: { limit: number, next_cursor: string | null, has_more: boolean } }>}
 */
export async function listLeads(filters, deps = {}) {
  const supabase = deps.supabase ?? getSupabaseAdmin();

  const { data, error } = await supabase.rpc("list_leads", {
    p_status: filters.status,
    p_source: filters.source,
    p_cursor_created_at: filters.cursor ? filters.cursor.created_at : null,
    p_cursor_id: filters.cursor ? filters.cursor.id : null,
    p_limit: filters.limit,
  });

  if (error) {
    throw error;
  }

  const rows = Array.isArray(data) ? data : [];
  const hasMore = rows.length > filters.limit;
  const pageRows = hasMore ? rows.slice(0, filters.limit) : rows;
  const lastRow = pageRows[pageRows.length - 1];

  return {
    leads: pageRows.map(formatLead),
    pagination: {
      limit: filters.limit,
      next_cursor:
        hasMore && lastRow
          ? encodeCursor({ created_at: lastRow.created_at, id: lastRow.id })
          : null,
      has_more: hasMore,
    },
  };
}

/**
 * Fetches a single lead by UUID together with its ordered notes.
 *
 * @param {string} id
 * @param {{ supabase?: import("@supabase/supabase-js").SupabaseClient }} [deps]
 * @returns {Promise<{ lead: Record<string, any>, notes: Array<Record<string, any>> }>}
 */
export async function getLeadById(id, deps = {}) {
  const supabase = deps.supabase ?? getSupabaseAdmin();

  const { data: lead, error: leadError } = await supabase
    .from("leads")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (leadError) {
    throw leadError;
  }

  if (!lead) {
    throw new AppError(404, "NOT_FOUND", "Lead not found.");
  }

  const { data: notes, error: notesError } = await supabase
    .from("lead_notes")
    .select("id, lead_id, body, created_at")
    .eq("lead_id", id)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });

  if (notesError) {
    throw notesError;
  }

  return {
    lead: formatLead(lead),
    notes: notes ?? [],
  };
}

/**
 * Atomically updates a lead's status and/or adds a note inside a single Postgres transaction.
 *
 * @param {string} id
 * @param {{ status?: string, note?: string }} patch
 * @param {{ supabase?: import("@supabase/supabase-js").SupabaseClient }} [deps]
 * @returns {Promise<{ lead: Record<string, any>, note: Record<string, any> | null }>}
 */
export async function updateLeadStatusAndNote(id, patch, deps = {}) {
  const supabase = deps.supabase ?? getSupabaseAdmin();

  const { data, error } = await supabase.rpc("update_lead_status_and_note", {
    p_id: id,
    p_status: patch.status ?? null,
    p_note: patch.note ?? null,
  });

  if (error) {
    throw error;
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    throw new Error("update_lead_status_and_note returned an unexpected empty result.");
  }

  if (row.outcome === "not_found") {
    throw new AppError(404, "NOT_FOUND", "Lead not found.");
  }

  if (row.outcome === "invalid_transition") {
    throw new AppError(
      409,
      "INVALID_TRANSITION",
      `Cannot transition lead from '${row.current_status}' to '${patch.status}'.`,
      { from: row.current_status, to: patch.status }
    );
  }

  return {
    lead: formatLead(row.lead),
    note: row.note ?? null,
  };
}
