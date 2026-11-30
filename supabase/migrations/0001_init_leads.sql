-- White & Gold Leads API — Initial Schema, Indexes, RLS, Triggers, and Atomic RPCs

-- 1. Tables
CREATE TABLE public.leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  phone_e164 text NOT NULL CHECK (phone_e164 ~ '^\+1[2-9][0-9]{9}$'),
  raw_phone text NOT NULL CHECK (char_length(btrim(raw_phone)) BETWEEN 1 AND 50),
  email text NULL CHECK (
    email IS NULL OR (email = lower(email) AND char_length(email) BETWEEN 3 AND 254)
  ),
  source text NOT NULL CHECK (
    source IN ('website', 'instagram', 'facebook', 'phone', 'referral')
  ),
  budget numeric(14, 2) NULL CHECK (
    budget IS NULL OR (budget >= 0 AND budget <= 1000000000)
  ),
  looking_for text NULL CHECK (
    looking_for IS NULL OR (char_length(btrim(looking_for)) >= 1 AND char_length(looking_for) <= 500)
  ),
  status text NOT NULL DEFAULT 'new' CHECK (
    status IN ('new', 'contacted', 'qualified', 'closed_won', 'closed_lost')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.lead_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.lead_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (
    source IN ('website', 'instagram', 'facebook', 'phone', 'referral')
  ),
  raw_phone text NOT NULL CHECK (char_length(btrim(raw_phone)) BETWEEN 1 AND 50),
  payload jsonb NOT NULL,
  is_duplicate boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Indexes
-- Enforce at most one OPEN lead per normalized Canadian phone number.
-- Closed leads (closed_won, closed_lost) are excluded so returning clients can open a new lead.
CREATE UNIQUE INDEX idx_leads_open_phone_unique
  ON public.leads (phone_e164)
  WHERE status NOT IN ('closed_won', 'closed_lost');

-- Keyset pagination indexes on (created_at DESC, id DESC) matching supported filters
CREATE INDEX idx_leads_created_id_desc
  ON public.leads (created_at DESC, id DESC);

CREATE INDEX idx_leads_status_created_id_desc
  ON public.leads (status, created_at DESC, id DESC);

CREATE INDEX idx_leads_source_created_id_desc
  ON public.leads (source, created_at DESC, id DESC);

CREATE INDEX idx_leads_status_source_created_id_desc
  ON public.leads (status, source, created_at DESC, id DESC);

-- Foreign-key lookup indexes
CREATE INDEX idx_lead_notes_lead_id_created_at
  ON public.lead_notes (lead_id, created_at ASC, id ASC);

CREATE INDEX idx_lead_submissions_lead_id_created_at
  ON public.lead_submissions (lead_id, created_at ASC);

-- 3. Trigger: keep leads.updated_at current when a note is added
CREATE OR REPLACE FUNCTION public.bump_lead_updated_at_on_note()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.leads
  SET updated_at = GREATEST(clock_timestamp(), updated_at)
  WHERE id = NEW.lead_id;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_lead_notes_bump_updated_at
  AFTER INSERT ON public.lead_notes
  FOR EACH ROW
  EXECUTE FUNCTION public.bump_lead_updated_at_on_note();

-- 4. Atomic Lead Creation / Duplicate Merge
-- Serialized per normalized phone via transaction advisory lock and backed by idx_leads_open_phone_unique.
CREATE OR REPLACE FUNCTION public.create_or_dedupe_lead(
  p_name text,
  p_phone_e164 text,
  p_raw_phone text,
  p_email text,
  p_source text,
  p_budget numeric,
  p_looking_for text,
  p_payload jsonb
)
RETURNS TABLE (
  lead jsonb,
  duplicate boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lead public.leads%ROWTYPE;
BEGIN
  -- Serialize concurrent submissions for the same phone number (including create-vs-close races)
  PERFORM pg_advisory_xact_lock(hashtextextended(p_phone_e164, 0));

  SELECT *
  INTO v_lead
  FROM public.leads
  WHERE phone_e164 = p_phone_e164
    AND status NOT IN ('closed_won', 'closed_lost')
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    -- Fill empty (NULL) optional fields only; never overwrite existing values
    IF (v_lead.email IS NULL AND p_email IS NOT NULL)
       OR (v_lead.budget IS NULL AND p_budget IS NOT NULL)
       OR (v_lead.looking_for IS NULL AND p_looking_for IS NOT NULL) THEN
      UPDATE public.leads
      SET
        email = COALESCE(email, p_email),
        budget = COALESCE(budget, p_budget),
        looking_for = COALESCE(looking_for, p_looking_for),
        updated_at = GREATEST(clock_timestamp(), updated_at)
      WHERE id = v_lead.id
      RETURNING * INTO v_lead;
    END IF;

    INSERT INTO public.lead_submissions (lead_id, source, raw_phone, payload, is_duplicate)
    VALUES (v_lead.id, p_source, p_raw_phone, p_payload, true);

    RETURN QUERY SELECT to_jsonb(v_lead), true;
    RETURN;
  END IF;

  INSERT INTO public.leads (
    name,
    phone_e164,
    raw_phone,
    email,
    source,
    budget,
    looking_for
  )
  VALUES (
    p_name,
    p_phone_e164,
    p_raw_phone,
    p_email,
    p_source,
    p_budget,
    p_looking_for
  )
  RETURNING * INTO v_lead;

  INSERT INTO public.lead_submissions (lead_id, source, raw_phone, payload, is_duplicate)
  VALUES (v_lead.id, p_source, p_raw_phone, p_payload, false);

  RETURN QUERY SELECT to_jsonb(v_lead), false;
END;
$$;

-- 5. Atomic Status Transition and Note Creation
-- Uses FOR UPDATE row locking so concurrent PATCH requests cannot bypass the state machine.
CREATE OR REPLACE FUNCTION public.update_lead_status_and_note(
  p_id uuid,
  p_status text,
  p_note text
)
RETURNS TABLE (
  outcome text,
  lead jsonb,
  note jsonb,
  current_status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lead public.leads%ROWTYPE;
  v_note public.lead_notes%ROWTYPE;
  v_has_note boolean := false;
  v_transition_allowed boolean := false;
BEGIN
  SELECT *
  INTO v_lead
  FROM public.leads
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::jsonb, NULL::jsonb, NULL::text;
    RETURN;
  END IF;

  IF p_status IS NOT NULL AND p_status <> v_lead.status THEN
    v_transition_allowed :=
      (v_lead.status = 'new' AND p_status IN ('contacted', 'closed_lost'))
      OR (v_lead.status = 'contacted' AND p_status IN ('qualified', 'closed_lost'))
      OR (v_lead.status = 'qualified' AND p_status IN ('closed_won', 'closed_lost'));

    IF NOT v_transition_allowed THEN
      RETURN QUERY SELECT 'invalid_transition'::text, NULL::jsonb, NULL::jsonb, v_lead.status;
      RETURN;
    END IF;

    UPDATE public.leads
    SET
      status = p_status,
      updated_at = GREATEST(clock_timestamp(), updated_at)
    WHERE id = p_id
    RETURNING * INTO v_lead;
  END IF;

  IF p_note IS NOT NULL THEN
    INSERT INTO public.lead_notes (lead_id, body)
    VALUES (p_id, p_note)
    RETURNING * INTO v_note;

    v_has_note := true;

    -- Re-read to capture updated_at bumped by trg_lead_notes_bump_updated_at
    SELECT *
    INTO v_lead
    FROM public.leads
    WHERE id = p_id;
  END IF;

  RETURN QUERY
  SELECT
    'ok'::text,
    to_jsonb(v_lead),
    CASE WHEN v_has_note THEN to_jsonb(v_note) ELSE NULL::jsonb END,
    v_lead.status;
END;
$$;

-- 6. Cursor-Based Pagination Query Function
-- Keeps exact microsecond precision and cleanly aligns with the composite indexes.
CREATE OR REPLACE FUNCTION public.list_leads(
  p_status text DEFAULT NULL,
  p_source text DEFAULT NULL,
  p_cursor_created_at timestamptz DEFAULT NULL,
  p_cursor_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 20
)
RETURNS SETOF public.leads
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fetch_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100) + 1;
BEGIN
  IF p_status IS NOT NULL AND p_source IS NOT NULL THEN
    RETURN QUERY
    SELECT l.*
    FROM public.leads l
    WHERE l.status = p_status
      AND l.source = p_source
      AND (
        p_cursor_created_at IS NULL
        OR (l.created_at, l.id) < (p_cursor_created_at, p_cursor_id)
      )
    ORDER BY l.created_at DESC, l.id DESC
    LIMIT v_fetch_limit;
  ELSIF p_status IS NOT NULL THEN
    RETURN QUERY
    SELECT l.*
    FROM public.leads l
    WHERE l.status = p_status
      AND (
        p_cursor_created_at IS NULL
        OR (l.created_at, l.id) < (p_cursor_created_at, p_cursor_id)
      )
    ORDER BY l.created_at DESC, l.id DESC
    LIMIT v_fetch_limit;
  ELSIF p_source IS NOT NULL THEN
    RETURN QUERY
    SELECT l.*
    FROM public.leads l
    WHERE l.source = p_source
      AND (
        p_cursor_created_at IS NULL
        OR (l.created_at, l.id) < (p_cursor_created_at, p_cursor_id)
      )
    ORDER BY l.created_at DESC, l.id DESC
    LIMIT v_fetch_limit;
  ELSE
    RETURN QUERY
    SELECT l.*
    FROM public.leads l
    WHERE (
      p_cursor_created_at IS NULL
      OR (l.created_at, l.id) < (p_cursor_created_at, p_cursor_id)
    )
    ORDER BY l.created_at DESC, l.id DESC
    LIMIT v_fetch_limit;
  END IF;
END;
$$;

-- 7. Row Level Security & Least-Privilege Grants
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_submissions ENABLE ROW LEVEL SECURITY;

-- No public/anon/authenticated policies are created, so client keys are denied by default.
REVOKE ALL ON TABLE public.leads, public.lead_notes, public.lead_submissions
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.leads, public.lead_notes, public.lead_submissions
  TO service_role;

REVOKE ALL ON FUNCTION public.bump_lead_updated_at_on_note()
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.create_or_dedupe_lead(text, text, text, text, text, numeric, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_or_dedupe_lead(text, text, text, text, text, numeric, text, jsonb)
  TO service_role;

REVOKE ALL ON FUNCTION public.update_lead_status_and_note(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_lead_status_and_note(uuid, text, text)
  TO service_role;

REVOKE ALL ON FUNCTION public.list_leads(text, text, timestamptz, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_leads(text, text, timestamptz, uuid, integer)
  TO service_role;
