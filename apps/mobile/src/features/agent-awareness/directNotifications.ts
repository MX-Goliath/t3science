import { requireOptionalNativeModule } from "expo";
import Constants from "expo-constants";
import { AppState, Platform } from "react-native";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@t3tools/contracts/environment";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../../connection/runtime";
import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { loadStoredDpopProofKeyPair } from "../cloud/dpop";
import { directNotificationConnections } from "./directNotificationConnections";

interface DirectNotificationsNative {
  configureDirectNotifications(configuration: string | null): Promise<void>;
  getDirectNotificationStatus(): Promise<string>;
  openBatterySettings(): void;
}

const native =
  Platform.OS === "android"
    ? requireOptionalNativeModule<DirectNotificationsNative>("T3AgentNotifications")
    : null;

export const supportsDirectNotifications =
  typeof native?.configureDirectNotifications === "function";

export const directNotificationsErrorAtom = Atom.make<string | null>(null).pipe(Atom.keepAlive);

const Status = Schema.fromJsonString(
  Schema.Struct({
    enabled: Schema.Boolean,
    connected: Schema.Number,
    total: Schema.Number,
    errors: Schema.optional(
      Schema.Array(
        Schema.Struct({
          environmentId: Schema.String,
          label: Schema.String,
          message: Schema.String,
        }),
      ),
    ),
  }),
);

const decodeStatus = Schema.decodeSync(Status);
const encodeConfiguration = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export async function readDirectNotificationStatus() {
  if (!supportsDirectNotifications) return null;
  return decodeStatus(await native!.getDirectNotificationStatus());
}

export function openDirectNotificationBatterySettings() {
  native?.openBatterySettings();
}

const configurationAtom = connectionAtomRuntime
  .atom((get) => {
    const preferences = get(mobilePreferencesAtom);
    if (!AsyncResult.isSuccess(preferences)) return Effect.never;
    if (preferences.value.directNotificationsEnabled !== true) return Effect.succeed(null);
    const catalog = get(environmentCatalog.catalogValueAtom);
    if (!catalog.isReady) return Effect.never;
    return Effect.gen(function* () {
      const routes = yield* directNotificationConnections(catalog.entries.values());
      // The service reconnects after boot without JS. Only reuse the key that paired these hosts.
      const key = routes.some((route) => "dpopToken" in route)
        ? yield* loadStoredDpopProofKeyPair().pipe(Effect.orElseSucceed(() => null))
        : null;
      const scheme = Constants.expoConfig?.scheme;
      const configuration = yield* encodeConfiguration({
        scheme: (Array.isArray(scheme) ? scheme[0] : scheme) ?? "t3science",
        dpopKey: key?.privateJwk,
        connections: routes.map((route) => ({
          ...route,
          protocol: String(ORCHESTRATION_PROTOCOL_VERSION),
          subscribeMethod: ORCHESTRATION_V2_WS_METHODS.subscribeShell,
        })),
      });
      return Redacted.make(configuration);
    });
  })
  .pipe(Atom.keepAlive);

export function installDirectNotifications(): () => void {
  if (!supportsDirectNotifications) return () => undefined;
  let disposed = false;
  let applied: string | null | undefined;
  let queue = Promise.resolve();
  const update = () => {
    queue = queue.then(async () => {
      if (disposed) return;
      const configuration = appAtomRegistry.get(configurationAtom);
      if (!AsyncResult.isSuccess(configuration) || configuration.waiting) return;
      const value = configuration.value === null ? null : Redacted.value(configuration.value);
      if (value === applied || (value !== null && AppState.currentState !== "active")) return;
      try {
        await native!.configureDirectNotifications(value);
        applied = value;
        appAtomRegistry.set(directNotificationsErrorAtom, null);
      } catch {
        // Native connection errors can include credentials; show a fixed message.
        appAtomRegistry.set(
          directNotificationsErrorAtom,
          "Could not start background notifications. Check notification permission and try turning them off and on.",
        );
      }
    });
  };
  const unsubscribe = appAtomRegistry.subscribe(configurationAtom, update, { immediate: true });
  const subscription = AppState.addEventListener("change", (state) => {
    if (state !== "active") return;
    applied = undefined;
    appAtomRegistry.refresh(configurationAtom);
    update();
  });
  return () => {
    disposed = true;
    unsubscribe();
    subscription.remove();
  };
}
