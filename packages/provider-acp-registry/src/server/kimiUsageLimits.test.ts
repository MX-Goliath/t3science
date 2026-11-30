import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { decodeKimiUsageLimits } from "./kimiUsageLimits.ts";

const checkedAt = "2026-11-30T09:00:00.000Z";
const usage = (usages: Record<string, unknown>) =>
  decodeKimiUsageLimits(JSON.stringify({ data: { kind: "ok", quota: { usages } } }), checkedAt);

describe("Kimi subscription usage", () => {
  it.effect(
    "uses the monthly total as the second indicator window on plans without weekly quota",
    () =>
      Effect.gen(function* () {
        const limits = yield* usage({
          monthCode: { usedRatio: 0.2 },
          monthTotal: { usedRatio: 0.81 },
          limit5h: { usedRatio: 0.37, resetAt: "2026-11-30T13:00:00+03:00" },
        });
        expect(limits.windows).toEqual([
          {
            id: "kimi-5h",
            label: "5h",
            kind: "session",
            usedPercent: 37,
            windowDurationMins: 300,
            resetsAt: "2026-11-30T10:00:00.000Z",
          },
          { id: "kimi-monthly", label: "Monthly", kind: "monthly", usedPercent: 81 },
          { id: "kimi-monthly-code", label: "Monthly Code", kind: "monthly", usedPercent: 20 },
        ]);
      }),
  );

  it.effect("keeps a reported weekly window and ignores unusable quota entries", () =>
    Effect.gen(function* () {
      const limits = yield* usage({
        limit5h: { usedRatio: 0, resetAt: "unknown" },
        limit7d: { usedRatio: 1.02 },
        monthTotal: { usedRatio: "missing" },
      });
      expect(limits.windows).toEqual([
        { id: "kimi-5h", label: "5h", kind: "session", usedPercent: 0, windowDurationMins: 300 },
        {
          id: "kimi-weekly",
          label: "Weekly",
          kind: "weekly",
          usedPercent: 100,
          windowDurationMins: 10080,
        },
      ]);
    }),
  );

  it.effect(
    "clears cached usage on sign-out and keeps it eligible for retention on transient errors",
    () =>
      Effect.gen(function* () {
        const error = (message: string, status?: number) =>
          decodeKimiUsageLimits(
            JSON.stringify({ data: { kind: "error", message, status } }),
            checkedAt,
          );
        const signedOut = yield* error('No token for "kimi-code". Run /login to authenticate.');
        const rejected = yield* error("Unauthorized", 401);
        const unavailable = yield* error("Unavailable", 503);
        expect(signedOut.unavailable?.reason).toBe("unsupported");
        expect(rejected.unavailable?.reason).toBe("unsupported");
        expect(unavailable.unavailable?.reason).toBe("probeFailed");
      }),
  );
});
