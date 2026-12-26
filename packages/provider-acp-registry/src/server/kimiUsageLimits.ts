/* oxlint-disable effecttsgo/node-builtin-import -- use a direct loopback connection for Kimi's ephemeral token. */
import * as NodeHttp from "node:http";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import {
  clampPercent,
  makeUnavailableUsageLimits,
  makeUsageLimits,
} from "@t3tools/provider-core/server/usageLimits";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import type { AcpRegistrySettings } from "../settings.ts";
import type { AcpRegistryCatalog } from "./AcpRegistrySupport.ts";

const decodeReady = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ origin: Schema.String, token: Schema.NonEmptyString })),
);
const decodeUsage = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      data: Schema.Union([
        Schema.Struct({
          kind: Schema.Literal("ok"),
          quota: Schema.Struct({ usages: Schema.Record(Schema.String, Schema.Unknown) }),
        }),
        Schema.Struct({
          kind: Schema.Literal("error"),
          message: Schema.String,
          status: Schema.optional(Schema.Number),
        }),
      ]),
    }),
  ),
);
const decodeWindow = Schema.decodeUnknownOption(
  Schema.Struct({
    usedRatio: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
    resetAt: Schema.optional(Schema.String),
  }),
);
const windows = {
  limit5h: { id: "kimi-5h", kind: "session", label: "5h", windowDurationMins: 5 * 60 },
  limit7d: { id: "kimi-weekly", kind: "weekly", label: "Weekly", windowDurationMins: 7 * 24 * 60 },
  monthTotal: { id: "kimi-monthly", kind: "monthly", label: "Monthly" },
  monthCode: { id: "kimi-monthly-code", kind: "monthly", label: "Monthly Code" },
} as const satisfies Record<string, Omit<ServerProviderUsageWindow, "usedPercent">>;

class KimiUsageRequestError extends Schema.TaggedError<
  KimiUsageRequestError,
  { readonly brand: unique symbol }
>()("KimiUsageRequestError", {
  cause: Schema.optional(Schema.Defect()),
  status: Schema.optional(Schema.Number),
}) {}

const readUsage = (port: number, token: string) =>
  Effect.tryPromise({
    try: (signal) =>
      new Promise<string>((resolve, reject) => {
        const request = NodeHttp.get(
          {
            hostname: "127.0.0.1",
            port,
            path: "/api/v1/oauth/usage",
            headers: { Authorization: `Bearer ${token}` },
            agent: false,
            signal,
          },
          async (response) => {
            try {
              if (response.statusCode !== 200) {
                throw new KimiUsageRequestError({ status: response.statusCode });
              }
              let body = "";
              response.setEncoding("utf8");
              for await (const chunk of response) {
                body += chunk;
                if (body.length > 64 * 1024) throw new KimiUsageRequestError({});
              }
              resolve(body);
            } catch (error) {
              response.destroy();
              reject(error);
            }
          },
        );
        request.once("error", reject);
      }),
    catch: (cause) => new KimiUsageRequestError({ cause }),
  });

export const decodeKimiUsageLimits = Effect.fn("KimiUsageLimits.decode")(function* (
  body: string,
  checkedAt: string,
) {
  const { data } = yield* decodeUsage(body);
  if (data.kind === "error") {
    return makeUnavailableUsageLimits({
      checkedAt,
      reason:
        data.status === 401 || data.message.startsWith("No token for ")
          ? "unsupported"
          : "probeFailed",
    });
  }
  return makeUsageLimits({
    checkedAt,
    windows: Object.entries(windows).flatMap(([key, window]) => {
      const value = decodeWindow(data.quota.usages[key]);
      if (Option.isNone(value)) return [];
      const reset = value.value.resetAt ? DateTime.make(value.value.resetAt) : Option.none();
      return [
        {
          ...window,
          usedPercent: clampPercent(value.value.usedRatio * 100),
          ...(Option.isSome(reset) ? { resetsAt: DateTime.formatIso(reset.value) } : {}),
        },
      ];
    }),
  });
});

export const probeKimiUsageLimits = Effect.fn("KimiUsageLimits.probe")(function* (input: {
  readonly catalog: AcpRegistryCatalog["Service"];
  readonly settings: AcpRegistrySettings;
  readonly environment: NodeJS.ProcessEnv;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const unavailable = (reason: "unsupported" | "probeFailed") =>
    makeUnavailableUsageLimits({ checkedAt, reason });
  const cwd = yield* HostProcess.HomeDirectory;

  // Let Kimi manage its own OAuth session and token rotation through its documented local API.
  return yield* Effect.gen(function* () {
    const { spawn } = yield* input.catalog.resolve(input.settings, cwd, input.environment);
    if (spawn.args.length !== 1 || spawn.args[0] !== "acp") return unavailable("unsupported");
    const args = ["web", "--json", "--host", "127.0.0.1", "--port", "0"];
    const env = { ...(spawn.env ?? input.environment), KIMI_DISABLE_TELEMETRY: "1" };
    const command = yield* resolveSpawnCommand(spawn.command, args, { env, extendEnv: false });
    const child = yield* spawner.spawn(
      ChildProcess.make(command.command, command.args, {
        cwd,
        env,
        extendEnv: false,
        shell: command.shell,
        stdin: "ignore",
        stderr: "ignore",
        forceKillAfter: "1 second",
      }),
    );
    const firstLine = yield* child.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runHead,
    );
    if (Option.isNone(firstLine)) return unavailable("probeFailed");
    const ready = yield* decodeReady(firstLine.value);
    const origin = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/.exec(ready.origin);
    const port = Number(origin?.[1]);
    if (origin === null || port > 65535) return unavailable("probeFailed");
    return yield* readUsage(port, ready.token).pipe(
      Effect.flatMap((body) => decodeKimiUsageLimits(body, checkedAt)),
    );
  }).pipe(
    Effect.scoped,
    Effect.timeout("15 seconds"),
    Effect.orElseSucceed(() => unavailable("probeFailed")),
  );
});
