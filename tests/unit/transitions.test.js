import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import {
  ALLOWED_TRANSITIONS,
  assertTransitionAllowed,
  isTransitionAllowed,
  LEAD_STATUSES,
} from "@/lib/leads/transitions";

describe("status transitions state machine", () => {
  it("allows every valid transition and same-status no-op, and blocks all others", () => {
    for (const from of LEAD_STATUSES) {
      for (const to of LEAD_STATUSES) {
        const expected = from === to || ALLOWED_TRANSITIONS[from].includes(to);
        expect(isTransitionAllowed(from, to)).toBe(expected);

        if (expected) {
          expect(() => assertTransitionAllowed(from, to)).not.toThrow();
        } else {
          try {
            assertTransitionAllowed(from, to);
            expect.unreachable(`Expected ${from} -> ${to} to throw 409`);
          } catch (err) {
            expect(err).toBeInstanceOf(AppError);
            expect(err.status).toBe(409);
            expect(err.code).toBe("INVALID_TRANSITION");
          }
        }
      }
    }
  });

  it("treats closed_won and closed_lost as final states", () => {
    expect(ALLOWED_TRANSITIONS.closed_won).toEqual([]);
    expect(ALLOWED_TRANSITIONS.closed_lost).toEqual([]);
    expect(isTransitionAllowed("closed_won", "closed_lost")).toBe(false);
    expect(isTransitionAllowed("closed_lost", "new")).toBe(false);
    expect(isTransitionAllowed("closed_won", "closed_won")).toBe(true);
  });
});
