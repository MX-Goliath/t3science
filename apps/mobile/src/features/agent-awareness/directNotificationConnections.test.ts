import { describe, expect, it } from "@effect/vitest";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionTarget,
  CredentialStore,
  DpopConnectionCredential,
  RelayConnectionTarget,
  type ConnectionCatalogEntry,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  directNotificationConnections,
  directNotificationRoutes,
} from "./directNotificationConnections";

const environmentId = EnvironmentId.make("server");
function entry(): ConnectionCatalogEntry {
  return {
    enabled: true,
    target: new BearerConnectionTarget({
      environmentId,
      label: "My server",
      connectionId: "saved",
    }),
    profile: Option.some(
      new BearerConnectionProfile({
        environmentId,
        label: "My server",
        connectionId: "saved",
        httpBaseUrl: "http://100.64.0.1:3000",
        wsBaseUrl: "ws://100.64.0.1:3000",
      }),
    ),
  };
}

describe("direct notification connections", () => {
  it("selects saved direct connections and excludes disabled, unsupported and cloud-authorized routes", () => {
    const direct = entry();
    expect(directNotificationRoutes([direct])).toEqual([
      {
        environmentId,
        label: "My server",
        connectionId: "saved",
        httpBaseUrl: "http://100.64.0.1:3000",
        wsBaseUrl: "ws://100.64.0.1:3000",
      },
    ]);
    const profile = Option.getOrThrow(direct.profile);
    if (profile._tag !== "BearerConnectionProfile") throw new Error("Expected a bearer profile");
    expect(
      directNotificationRoutes([
        { ...direct, enabled: false },
        { ...direct, unsupportedReason: "unsupported" },
        { ...direct, profile: Option.none() },
        {
          ...direct,
          profile: Option.some(
            new BearerConnectionProfile({ ...profile, authorization: "t3-connect" }),
          ),
        },
        {
          ...direct,
          profile: Option.some(
            new BearerConnectionProfile({ ...profile, environmentId: EnvironmentId.make("other") }),
          ),
        },
      ]),
    ).toEqual([]);
  });

  it("uses a paired alternate route for a relay environment without requiring its cloud credentials", () => {
    const direct = entry();
    const relay = new RelayConnectionTarget({ environmentId, label: "My server" });
    expect(
      directNotificationRoutes([{ ...direct, target: relay, profile: Option.none() }]),
    ).toEqual([]);
    expect(
      directNotificationRoutes([
        { ...direct, target: relay, profile: Option.none(), alternateRoutes: [direct] },
      ]),
    ).toHaveLength(1);
  });

  it.effect(
    "keeps key-bound pairings and usable alternate addresses with their own credentials",
    () =>
      Effect.gen(function* () {
        const route = (connectionId: string, origin: string, learned = false) => {
          const base = { connectionId, environmentId, label: "My server" };
          return {
            target: new BearerConnectionTarget(base),
            profile: Option.some(
              new BearerConnectionProfile({
                ...base,
                httpBaseUrl: origin,
                wsBaseUrl: origin.replace(/^http/, "ws"),
                ...(learned ? { learned: true as const } : {}),
              }),
            ),
          };
        };
        const connections = yield* directNotificationConnections([
          {
            enabled: true,
            ...route("removed", "https://old.example"),
            alternateRoutes: [
              route("learned:server:http://192.168.1.2@paired", "http://192.168.1.2", true),
              route("learned:server:https://tail.example@paired", "https://tail.example", true),
              route("paired", "https://host.example"),
              entry(),
            ],
          },
        ]);
        expect(connections.map((connection) => connection.httpBaseUrl)).toEqual([
          "https://tail.example",
          "https://host.example",
          "http://100.64.0.1:3000",
        ]);
        expect(connections[0]).toMatchObject({ dpopToken: "bound", expiresAtEpochMs: 123 });
        expect(connections[0]).not.toHaveProperty("bearerToken");
        expect(connections[2]).toMatchObject({ bearerToken: "legacy" });
      }).pipe(
        Effect.provideService(
          CredentialStore.ConnectionCredentialStore,
          CredentialStore.make({
            get: (id) =>
              Effect.succeed(
                Option.fromUndefinedOr(
                  new Map<string, BearerConnectionCredential | DpopConnectionCredential>([
                    ["saved", new BearerConnectionCredential({ token: "legacy" })],
                    [
                      "paired",
                      new DpopConnectionCredential({ accessToken: "bound", expiresAtEpochMs: 123 }),
                    ],
                  ]).get(id),
                ),
              ),
            put: () => Effect.void,
            remove: () => Effect.void,
          }),
        ),
      ),
  );
});
