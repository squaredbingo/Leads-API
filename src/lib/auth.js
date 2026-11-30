import { createHash, timingSafeEqual } from "node:crypto";
import { AppError } from "./errors.js";

/**
 * Produces a fixed 32-byte SHA-256 digest so `timingSafeEqual` never throws on
 * mismatched input lengths and does not leak secret length via timing.
 *
 * @param {string} value
 * @returns {Buffer}
 */
function sha256Digest(value) {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Verifies the `x-api-key` header using a constant-time comparison.
 * Fails closed (401) if `process.env.API_KEY` is missing or empty, or if the header
 * is missing or invalid.
 *
 * @param {Request} request
 * @throws {AppError} 401 when unauthorized or server API_KEY is unconfigured
 */
export function requireApiKey(request) {
  const configuredKey = process.env.API_KEY?.trim();
  if (!configuredKey) {
    console.error("[leads-api] API_KEY environment variable is not configured; failing closed.");
    throw new AppError(401, "UNAUTHORIZED", "Invalid or missing API key.");
  }

  const providedKey = request.headers.get("x-api-key")?.trim();
  if (!providedKey) {
    throw new AppError(401, "UNAUTHORIZED", "Invalid or missing API key.");
  }

  const expectedDigest = sha256Digest(configuredKey);
  const providedDigest = sha256Digest(providedKey);

  if (!timingSafeEqual(expectedDigest, providedDigest)) {
    throw new AppError(401, "UNAUTHORIZED", "Invalid or missing API key.");
  }
}
