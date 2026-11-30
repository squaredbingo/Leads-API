import { handleCreateLead, handleListLeads } from "@/lib/leads/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/leads
 *
 * @param {Request} request
 */
export async function POST(request) {
  return handleCreateLead(request);
}

/**
 * GET /api/leads
 *
 * @param {Request} request
 */
export async function GET(request) {
  return handleListLeads(request);
}
