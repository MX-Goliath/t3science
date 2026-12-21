import { requireOptionalNativeModule } from "expo";
import * as Network from "expo-network";
import { AppRegistry, AppState, Platform } from "react-native";

interface DraftSyncModule {
  isHeadless(): boolean;
  configure(enabled: boolean): Promise<void>;
  schedule(): Promise<void>;
  finish(id: string, success: boolean): void;
}

const worker =
  Platform.OS === "android" ? requireOptionalNativeModule<DraftSyncModule>("T3DraftSync") : null;

export const backgroundLaunch = worker?.isHeadless() === true;
if (worker) {
  AppRegistry.registerHeadlessTask("T3DraftSync", () => async ({ id }: { id: string }) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    let ok = false;
    try {
      const { refreshDraftsInBackground } =
        require("./offlineWorkspace") as typeof import("./offlineWorkspace");
      ok = await refreshDraftsInBackground(controller.signal);
    } catch {
      // WorkManager will retry after transient storage or connection failures.
    } finally {
      clearTimeout(timeout);
      worker.finish(id, ok);
    }
  });
}

export function scheduleDraftSync(enabled: boolean) {
  if (!worker) return;
  void worker.configure(enabled).catch(() => undefined);
  if (!enabled) return;
  const enqueue = () => void worker.schedule().catch(() => undefined);
  const lifecycle = AppState.addEventListener("change", (state) => {
    if (state === "background") enqueue();
  });
  const network = Network.addNetworkStateListener((state) => {
    if (
      AppState.currentState === "background" &&
      state.isConnected &&
      state.type === Network.NetworkStateType.WIFI
    )
      enqueue();
  });
  return () => {
    lifecycle.remove();
    network.remove();
  };
}
