import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /
 * Returns a minimal service descriptor so opening the base URL in a browser
 * shows a clear status response instead of a 404.
 */
export async function GET() {
  return NextResponse.json(
    {
      service: "leads-api",
      status: "ok",
      endpoints: [
        "POST /api/leads",
        "GET /api/leads",
        "GET /api/leads/:id",
        "PATCH /api/leads/:id",
      ],
      auth: "x-api-key header required on /api/leads*",
    },
    { status: 200 }
  );
}
