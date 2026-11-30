import {
  handleGetLeadById,
  handlePatchLeadById,
} from "@/lib/leads/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/leads/:id
 *
 * @param {Request} request
 * @param {{ params: Promise<{ id: string }> }} context
 */
export async function GET(request, context) {
  return handleGetLeadById(request, context);
}

/**
 * PATCH /api/leads/:id
 *
 * @param {Request} request
 * @param {{ params: Promise<{ id: string }> }} context
 */
export async function PATCH(request, context) {
  return handlePatchLeadById(request, context);
}
