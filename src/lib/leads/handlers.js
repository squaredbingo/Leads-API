import { NextResponse } from "next/server";
import { requireApiKey } from "@/lib/auth";
import { AppError, errorResponse } from "@/lib/errors";
import {
  createOrDedupeLead,
  getLeadById,
  listLeads,
  updateLeadStatusAndNote,
} from "./service.js";
import {
  isValidUuid,
  validateCreateLeadInput,
  validateListLeadsQuery,
  validatePatchLeadInput,
} from "./validation.js";

/**
 * Parses a JSON request body safely, converting malformed JSON into a 400 AppError.
 *
 * @param {Request} request
 * @returns {Promise<unknown>}
 */
async function parseJsonBody(request) {
  try {
    return await request.json();
  } catch {
    throw new AppError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
}

/**
 * Resolves Next.js dynamic route params (a Promise in Next.js 15)
 * and ensures `:id` is a valid UUID, returning 404 otherwise.
 *
 * @param {{ params?: Promise<{ id?: string }> | { id?: string } }} context
 * @returns {Promise<string>}
 */
async function requireLeadId(context) {
  const params = await Promise.resolve(context?.params ?? {});
  const id = params?.id;

  if (!isValidUuid(id)) {
    throw new AppError(404, "NOT_FOUND", "Lead not found.");
  }

  return id;
}

/**
 * Handles `POST /api/leads` with optional dependency injection for unit tests.
 *
 * @param {Request} request
 * @param {{ createOrDedupeLead?: typeof createOrDedupeLead }} [deps]
 * @returns {Promise<NextResponse>}
 */
export async function handleCreateLead(request, deps = {}) {
  try {
    requireApiKey(request);
    const rawBody = await parseJsonBody(request);
    const validated = validateCreateLeadInput(rawBody);
    const createFn = deps.createOrDedupeLead ?? createOrDedupeLead;
    const result = await createFn(validated, rawBody);

    return NextResponse.json(result, {
      status: result.duplicate ? 200 : 201,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Handles `GET /api/leads` with optional dependency injection for unit tests.
 *
 * @param {Request} request
 * @param {{ listLeads?: typeof listLeads }} [deps]
 * @returns {Promise<NextResponse>}
 */
export async function handleListLeads(request, deps = {}) {
  try {
    requireApiKey(request);
    const { searchParams } = new URL(request.url);
    const filters = validateListLeadsQuery(searchParams);
    const listFn = deps.listLeads ?? listLeads;
    const result = await listFn(filters);

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Handles `GET /api/leads/:id` with optional dependency injection for unit tests.
 *
 * @param {Request} request
 * @param {{ params?: Promise<{ id?: string }> | { id?: string } }} context
 * @param {{ getLeadById?: typeof getLeadById }} [deps]
 * @returns {Promise<NextResponse>}
 */
export async function handleGetLeadById(request, context, deps = {}) {
  try {
    requireApiKey(request);
    const id = await requireLeadId(context);
    const getFn = deps.getLeadById ?? getLeadById;
    const result = await getFn(id);

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return errorResponse(err);
  }
}

/**
 * Handles `PATCH /api/leads/:id` with optional dependency injection for unit tests.
 *
 * @param {Request} request
 * @param {{ params?: Promise<{ id?: string }> | { id?: string } }} context
 * @param {{ updateLeadStatusAndNote?: typeof updateLeadStatusAndNote }} [deps]
 * @returns {Promise<NextResponse>}
 */
export async function handlePatchLeadById(request, context, deps = {}) {
  try {
    requireApiKey(request);
    const id = await requireLeadId(context);
    const rawBody = await parseJsonBody(request);
    const patch = validatePatchLeadInput(rawBody);
    const updateFn = deps.updateLeadStatusAndNote ?? updateLeadStatusAndNote;
    const result = await updateFn(id, patch);

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return errorResponse(err);
  }
}
