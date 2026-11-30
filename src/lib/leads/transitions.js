import { AppError } from "@/lib/errors";

export const LEAD_STATUSES = [
  "new",
  "contacted",
  "qualified",
  "closed_won",
  "closed_lost",
];

export const OPEN_LEAD_STATUSES = ["new", "contacted", "qualified"];

/** @type {Record<string, readonly string[]>} */
export const ALLOWED_TRANSITIONS = {
  new: ["contacted", "closed_lost"],
  contacted: ["qualified", "closed_lost"],
  qualified: ["closed_won", "closed_lost"],
  closed_won: [],
  closed_lost: [],
};

/**
 * Returns true if moving from `fromStatus` to `toStatus` is permitted.
 * Moving to the same status is treated as a valid no-op.
 *
 * @param {string} fromStatus
 * @param {string} toStatus
 * @returns {boolean}
 */
export function isTransitionAllowed(fromStatus, toStatus) {
  if (!LEAD_STATUSES.includes(fromStatus) || !LEAD_STATUSES.includes(toStatus)) {
    return false;
  }

  if (fromStatus === toStatus) {
    return true;
  }

  const allowedNext = ALLOWED_TRANSITIONS[fromStatus] ?? [];
  return allowedNext.includes(toStatus);
}

/**
 * Throws a 409 AppError if transitioning from `fromStatus` to `toStatus` is invalid.
 *
 * @param {string} fromStatus
 * @param {string} toStatus
 */
export function assertTransitionAllowed(fromStatus, toStatus) {
  if (!isTransitionAllowed(fromStatus, toStatus)) {
    throw new AppError(
      409,
      "INVALID_TRANSITION",
      `Cannot transition lead from '${fromStatus}' to '${toStatus}'.`,
      { from: fromStatus, to: toStatus }
    );
  }
}
