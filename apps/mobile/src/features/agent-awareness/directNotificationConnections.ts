import {
  type ConnectionCatalogEntry,
  credentialConnectionId,
  CredentialStore,
  usableRoutes,
} from "@t3tools/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

export function directNotificationRoutes(entries: Iterable<ConnectionCatalogEntry>) {
  return [...entries].flatMap((entry) => {
    if (!entry.enabled || entry.unsupportedReason !== undefined) return [];
    return usableRoutes(entry).flatMap((route) => {
      if (route.target._tag !== "BearerConnectionTarget" || Option.isNone(route.profile)) return [];
      const profile = route.profile.value;
      if (
        profile._tag !== "BearerConnectionProfile" ||
        profile.authorization === "t3-connect" ||
        profile.environmentId !== entry.target.environmentId ||
        route.target.environmentId !== profile.environmentId ||
        route.target.connectionId !== profile.connectionId
      )
        return [];
      return [
        {
          environmentId: entry.target.environmentId,
          label: entry.target.label,
          connectionId: credentialConnectionId(route.target.connectionId),
          httpBaseUrl: profile.httpBaseUrl,
          wsBaseUrl: profile.wsBaseUrl,
        },
      ];
    });
  });
}

export const directNotificationConnections = Effect.fn("mobile.directNotificationConnections")(
  function* (entries: Iterable<ConnectionCatalogEntry>) {
    const credentials = yield* CredentialStore.ConnectionCredentialStore;
    const connections = [];
    for (const { connectionId, ...route } of directNotificationRoutes(entries)) {
      const saved = yield* credentials.get(connectionId);
      if (Option.isNone(saved)) continue;
      const credential = saved.value;
      if (credential._tag === "DpopConnectionCredential") {
        if (credential.accessToken.trim() === "") continue;
        connections.push({
          ...route,
          dpopToken: credential.accessToken,
          expiresAtEpochMs: credential.expiresAtEpochMs,
        });
      } else if (credential.token.trim() !== "") {
        connections.push({ ...route, bearerToken: credential.token });
      }
    }
    return connections;
  },
);
