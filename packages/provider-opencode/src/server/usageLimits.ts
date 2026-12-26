import * as NodeSqlite from "node:sqlite";

import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts/providerUsageLimits";
import * as Cause from "effect/Cause";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Hex from "effect/encoding/Hex";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import {
  clampPercent,
  makeUnavailableUsageLimits,
  makeUsageLimits,
} from "@t3tools/provider-core/server/usageLimits";
import * as HostProcess from "@t3tools/shared/HostProcess";

const AuthFile = Schema.Struct({ "opencode-go": Schema.optionalKey(Schema.Unknown) });
const ApiAuth = Schema.Struct({ type: Schema.Literal("api"), key: Schema.String });
const decodeAuthFile = Schema.decodeEffect(Schema.fromJsonString(AuthFile));
const decodeApiAuth = Schema.decodeUnknownOption(ApiAuth);
// OpenCode 2's database tags a stored key "key"; auth.json tags it "api".
const StoredKey = Schema.Struct({
  type: Schema.Literal("key"),
  key: Schema.String,
  metadata: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ server: Schema.optionalKey(Schema.Unknown) })),
  ),
});
const decodeStoredKey = Schema.decodeOption(Schema.fromJsonString(StoredKey));
const UsageWindow = Schema.Struct({
  percent: Schema.Finite,
  resetsAt: Schema.optionalKey(Schema.Unknown),
});
const UsageResponse = Schema.Struct({
  usage: Schema.Record(Schema.String, Schema.Unknown),
});
const decodeUsageResponse = Schema.decodeUnknownOption(UsageResponse);
const decodeUsageWindow = Schema.decodeUnknownOption(UsageWindow);
const decodeResetTime = Schema.decodeUnknownOption(Schema.DateTimeUtcFromString);
const GO_WINDOWS = [
  { key: "rolling", id: "go_rolling", kind: "session", label: "Go session", minutes: 5 * 60 },
  { key: "weekly", id: "go_weekly", kind: "weekly", label: "Go weekly", minutes: 7 * 24 * 60 },
  {
    key: "monthly",
    id: "go_monthly",
    kind: "monthly",
    label: "Go monthly",
    minutes: 30 * 24 * 60,
  },
] as const;

/** Keep valid quota windows even when another window or its reset time is absent. */
function normalizeOpenCodeGoUsage(
  payload: unknown,
  checkedAt = "1970-01-01T00:00:00.000Z",
): ServerProviderUsageLimits | undefined {
  const body = decodeUsageResponse(payload);
  if (Option.isNone(body)) return undefined;
  const windows: ServerProviderUsageWindow[] = [];
  for (const definition of GO_WINDOWS) {
    const window = decodeUsageWindow(body.value.usage[definition.key]);
    if (Option.isNone(window)) continue;
    const reset = decodeResetTime(window.value.resetsAt);
    windows.push({
      id: definition.id,
      kind: definition.kind,
      label: definition.label,
      windowDurationMins: definition.minutes,
      usedPercent: clampPercent(window.value.percent),
      ...(Option.isSome(reset) ? { resetsAt: DateTime.formatIso(reset.value) } : {}),
    });
  }
  return windows.length > 0 ? makeUsageLimits({ checkedAt, windows }) : undefined;
}

function resolveOpenCodeGoAuthFile(context: {
  readonly environment: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  readonly path: Path.Path;
}): string {
  const dataHome =
    context.environment.XDG_DATA_HOME?.trim() ||
    (context.platform === "darwin"
      ? context.path.join(context.homeDir, "Library", "Application Support")
      : context.path.join(context.homeDir, ".local", "share"));
  return context.path.join(dataHome, "opencode", "auth.json");
}

// Select before decoding so an OAuth or self-hosted connection cannot fall
// through to another stored account. NULL-active rows predate the selection flag.
class OpenCodeCredentialReadError extends Schema.TaggedError<OpenCodeCredentialReadError>()(
  "OpenCodeCredentialReadError",
  { databasePath: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not read OpenCode credentials from ${this.databasePath}.`;
  }
}

// Returns "" for a row without a usable key, so callers can tell it from no row.
const readStoredApiKey = (databasePath: string, integrationId: "opencode" | "opencode-go") =>
  Effect.try({
    try: () => {
      const database = new NodeSqlite.DatabaseSync(databasePath, { readOnly: true });
      try {
        database.exec("PRAGMA busy_timeout = 100");
        const row = database
          .prepare(
            `SELECT value, active FROM credential
             WHERE integration_id = ?
             ORDER BY active IS NOT 0 DESC, active DESC, time_created DESC, id DESC LIMIT 1`,
          )
          .get(integrationId);
        if (!row) return undefined;
        const stored =
          row.active !== 0 && typeof row.value === "string"
            ? Option.getOrUndefined(decodeStoredKey(row.value))
            : undefined;
        const server = stored?.metadata?.server;
        if (typeof server === "string") {
          const url = new URL(server);
          if (`${url.origin}${url.pathname.replace(/\/+$/, "")}` !== "https://opencode.ai/console")
            return "";
        }
        return stored?.key.trim() ?? "";
      } finally {
        database.close();
      }
    },
    catch: (cause) => new OpenCodeCredentialReadError({ databasePath, cause }),
  }).pipe(Effect.orElseSucceed(() => ""));

/** External OpenCode servers own their credentials; never read the host's account for them. */
export const readOpenCodeGoUsageLimits = Effect.fn("readOpenCodeGoUsageLimits")(function* (input: {
  readonly enabled: boolean;
  readonly serverUrl: string;
  readonly environment: NodeJS.ProcessEnv;
}) {
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const unsupported = makeUnavailableUsageLimits({ checkedAt, reason: "unsupported" });
  const failed = (message: string) =>
    makeUnavailableUsageLimits({ checkedAt, reason: "probeFailed", message });
  if (!input.enabled || input.serverUrl.trim()) return unsupported;

  return yield* Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const platform = yield* HostProcess.Platform;
    const env = input.environment;
    const authPath = resolveOpenCodeGoAuthFile({
      path: yield* Path.Path,
      environment: env,
      platform,
      homeDir:
        (platform === "win32" ? env.USERPROFILE || env.HOME : env.HOME) ||
        (yield* HostProcess.HomeDirectory),
    });
    const contents =
      env.OPENCODE_AUTH_CONTENT ||
      (yield* fs.readFileString(authPath).pipe(
        Effect.catchTags({
          PlatformError: (error) =>
            error.reason._tag === "NotFound" ? Effect.succeed("{}") : Effect.fail(error),
        }),
      ));
    const auth = yield* decodeAuthFile(contents);
    const apiAuth = decodeApiAuth(auth["opencode-go"]);
    // OpenCode overlays stored API credentials after environment credentials.
    const goKey = (Option.isSome(apiAuth) ? apiAuth.value.key : env.OPENCODE_API_KEY)?.trim();
    // Console supplies Go credentials in OpenCode 2. Inline auth explicitly
    // overrides local credentials, including the Console connection.
    const databaseFile = env.OPENCODE_DB ?? "opencode.db";
    const databasePath = path.resolve(path.dirname(authPath), databaseFile);
    const readsDatabase = !env.OPENCODE_AUTH_CONTENT && databaseFile !== ":memory:";
    const consoleKey = readsDatabase ? yield* readStoredApiKey(databasePath, "opencode") : "";
    // OpenCode 2 imports auth.json once, so a replaced Go key only exists here.
    const storedGoKey = readsDatabase ? yield* readStoredApiKey(databasePath, "opencode-go") : "";
    // OpenCode 2 connects Go through Console when the environment key has Go, which
    // puts that key ahead of a stored Go key. Any Console row, even an inactive or
    // rejected one, stops OpenCode from using the environment key there.
    const environmentKey =
      storedGoKey && consoleKey === undefined ? env.OPENCODE_API_KEY?.trim() : undefined;
    const storedKeys = [consoleKey, environmentKey, storedGoKey];
    const keys = [...new Set([...storedKeys, goKey].filter((key): key is string => Boolean(key)))];
    let apiKey = keys[0];
    if (!apiKey) return unsupported;

    const client = yield* HttpClient.HttpClient;
    const readUsage = (key: string) =>
      client.execute(
        HttpClientRequest.get("https://opencode.ai/zen/go/v1/usage").pipe(
          HttpClientRequest.bearerToken(key),
        ),
      );
    let response = yield* readUsage(apiKey);
    for (const key of keys.slice(1)) {
      if (response.status !== 401 && response.status !== 403) break;
      apiKey = key;
      response = yield* readUsage(apiKey);
    }
    // A valid Zen key can exist without a Go subscription.
    if (response.status === 403) return unsupported;
    if (response.status < 200 || response.status >= 300)
      return failed(
        `OpenCode Go usage request failed (HTTP ${response.status}).${
          response.status === 401 ? " Check the OpenCode Go API key." : ""
        }`,
      );
    const decoded = yield* HttpClientResponse.schemaBodyJson(UsageResponse)(response).pipe(
      Effect.option,
    );
    if (Option.isNone(decoded))
      return failed("T3 Code could not read the OpenCode Go usage response.");
    const limits = normalizeOpenCodeGoUsage(decoded.value, checkedAt);
    if (!limits) return failed("T3 Code could not read the OpenCode Go usage response.");
    const digest = yield* Digest.Digest;
    // Unkeyed hashes match across environments; random Go keys resist offline guessing.
    const credentialFingerprint = yield* digest
      .digest(Digest.sha256, new TextEncoder().encode(`opencode-go\0${apiKey}`))
      .pipe(Effect.map(Hex.encode), Effect.orDie);
    return {
      ...limits,
      credentialFingerprint,
    };
  }).pipe(
    Effect.timeout("5 seconds"),
    Effect.catch((error) =>
      Effect.succeed(
        failed(
          Cause.isTimeoutError(error)
            ? "The OpenCode Go usage check timed out after 5 seconds."
            : error._tag === "HttpClientError"
              ? "Could not reach OpenCode Go to read usage."
              : `Could not read OpenCode credentials (${
                  input.environment.OPENCODE_AUTH_CONTENT ? "OPENCODE_AUTH_CONTENT" : "auth.json"
                }).`,
        ),
      ),
    ),
  );
});
