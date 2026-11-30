import { NextResponse } from "next/server";

/**
 * Application error carrying HTTP status, machine-readable code, and safe details.
 */
export class AppError extends Error {
  /**
   * @param {number} status
   * @param {string} code
   * @param {string} message
   * @param {unknown} [details=null]
   */
  constructor(status, code, message, details = null) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Formats any thrown error into the single standard API error envelope:
 * `{ error: { code, message, details } }`.
 * Unknown errors return 500 with no internal details leaked.
 *
 * @param {unknown} err
 * @returns {NextResponse}
 */
export function errorResponse(err) {
  if (err instanceof AppError) {
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
          details: err.details ?? null,
        },
      },
      { status: err.status }
    );
  }

  console.error("[leads-api] Unexpected internal error:", err);

  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred.",
        details: null,
      },
    },
    { status: 500 }
  );
}
