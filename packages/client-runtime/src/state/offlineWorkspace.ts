// oxlint-disable effecttsgo/global-timers -- UI store subscriptions own and cancel their debounce timers outside Effect.
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type OfflineDraft } from "@t3tools/contracts/offlineWorkspace";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { type ServerConfig } from "@t3tools/contracts/server";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { enabledEnvironmentIds, type EnvironmentCatalogState } from "./connections.ts";
import { draftReplica, type DraftStore } from "./offlineDrafts.ts";
import { createHistoryRefresh } from "./offlineHistory.ts";
import { createOfflineRefresh } from "./offlineRefresh.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
  runAtomCommand,
} from "./runtime.ts";
import type { EnvironmentShellState } from "./shell.ts";
import { createEnvironmentSessionAtoms } from "./session.ts";

export { withOfflineHistory, offlineMessageLabel } from "./offlineHistory.ts";
export type { DraftStore, LocalDraft } from "./offlineDrafts.ts";

interface WorkspaceOptions<R, E> {
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>;
  registry: AtomRegistry.AtomRegistry;
  catalog: Atom.Atom<EnvironmentCatalogState>;
  config: (id: EnvironmentId) => Atom.Atom<ServerConfig | null>;
  shell: (id: EnvironmentId) => Atom.Atom<EnvironmentShellState>;
  store: DraftStore;
  prefetch: boolean;
}

export function installOfflineWorkspace<R, E>(options: WorkspaceOptions<R, E>) {
  return createOfflineWorkspace(options).stop;
}

export function createOfflineWorkspace<R, E>(options: WorkspaceOptions<R, E>) {
  const { runtime, registry, store } = options;
  const write = createEnvironmentRpcCommand(runtime, {
    tag: WS_METHODS.offlineDraftWrite,
    label: "offline:write",
  });
  const updates = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    tag: WS_METHODS.offlineDraftsSubscribe,
    label: "offline:drafts",
    idleTtlMs: 0,
    transform: (stream) =>
      stream.pipe(
        Stream.scan(
          () => new Map<string, OfflineDraft>(),
          (current, event) => {
            if (event._tag === "snapshot") return new Map(event.drafts.map((row) => [row.id, row]));
            const next = new Map(current);
            if (event.draft.text) next.set(event.draft.id, event.draft);
            else next.delete(event.draft.id);
            return next;
          },
        ),
        Stream.drop(1),
      ),
  });
  const history = options.prefetch ? createHistoryRefresh(runtime) : null;
  const active = new Map<EnvironmentId, ReturnType<typeof start>>();
  function start(environmentId: EnvironmentId) {
    const controller = new AbortController();
    const { signal } = controller;
    const runOptions = { signal, reportFailure: false };
    let replica: ReturnType<typeof draftReplica> | undefined;
    let remote: Map<string, OfflineDraft> | undefined;
    let busy = false;
    let dirty = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let warming: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let background: ReturnType<typeof createOfflineRefresh> | undefined;
    const feed = updates({ environmentId, input: {} });
    function schedule(delay = 500) {
      if (signal.aborted || !remote) return;
      if (busy) {
        dirty = true;
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => void sync(), delay);
    }
    async function sync() {
      if (signal.aborted || !remote) return;
      busy = true;
      dirty = false;
      let failed = false;
      try {
        replica ??= draftReplica(environmentId, store, await store.load(environmentId));
        if (signal.aborted || !remote) return;
        const writes = replica.reconcile(remote);
        await replica.persist();
        for (const input of writes) {
          if (signal.aborted || !remote) return;
          const before = remote.get(input.id);
          const result = await runAtomCommand(
            registry,
            write,
            { environmentId, input },
            runOptions,
          );
          if (signal.aborted || !remote) return;
          if (result._tag === "Failure") {
            failed = true;
            continue;
          }
          if (remote.get(input.id) === before) {
            const saved = result.value;
            if (saved?.text) remote.set(input.id, saved);
            else {
              remote.delete(input.id);
              if (saved && input.text) replica.retire(input);
            }
          }
          dirty = true;
        }
        // A write alone isn't a durable acknowledgement. Reconcile its revision and
        // flush the ledger before allowing the OS to suspend the worker.
        if (!dirty && !writes.length && remote && !signal.aborted)
          background?.settled("drafts", true);
      } catch {
        failed = true;
      } finally {
        busy = false;
        if (failed) {
          background?.settled("drafts", false);
          schedule(10000);
        } else if (dirty) schedule(100);
      }
    }
    const stopLocal = store.listen(() => schedule());
    const live = Atom.make(
      (get) =>
        get(options.config(environmentId))?.offlineWorkspace === true &&
        get(options.shell(environmentId)).status === "live",
    );
    const enabled = Atom.make((get) => get(live) && get(write.permissionAtom(environmentId)));
    let stopFeed: (() => void) | undefined;
    const stopEnabled = registry.subscribe(
      enabled,
      (ready) => {
        stopFeed?.();
        clearTimeout(retry);
        remote = undefined;
        if (!ready) return;
        stopFeed = registry.subscribe(
          feed,
          (result) => {
            clearTimeout(retry);
            if (result._tag === "Success") {
              remote = new Map(result.value);
              schedule(50);
            } else if (result._tag === "Failure") {
              remote = undefined;
              retry = setTimeout(() => registry.refresh(feed), 10000);
            }
          },
          { immediate: true },
        );
      },
      { immediate: true },
    );
    const rows = Atom.make((get) =>
      history && get(live) && get(history.permissionAtom(environmentId))
        ? Option.getOrNull(get(options.shell(environmentId)).snapshot)?.threads
        : undefined,
    );
    let refreshing = false;
    let refreshRequested = false;
    function scheduleHistory(delay = 1200) {
      if (signal.aborted || !history || warming) return;
      if (refreshing) {
        refreshRequested = true;
        return;
      }
      warming = setTimeout(() => {
        warming = undefined;
        const latest = registry.get(rows);
        if (!latest || signal.aborted) return;
        refreshing = true;
        refreshRequested = false;
        void runAtomCommand(
          registry,
          history.refresh,
          {
            environmentId,
            threads: latest,
            active: () => !signal.aborted && registry.get(rows) !== undefined,
          },
          runOptions,
        ).then((result) => {
          refreshing = false;
          if (signal.aborted || !registry.get(rows)) return;
          if (result._tag === "Failure") {
            background?.settled("history", false);
            scheduleHistory(15000);
          } else if (refreshRequested) scheduleHistory();
          else background?.settled("history", true);
        });
      }, delay);
    }
    const stopHistory =
      history &&
      registry.subscribe(
        rows,
        (threads) => {
          if (threads) scheduleHistory();
          else {
            clearTimeout(warming);
            warming = undefined;
          }
        },
        { immediate: true },
      );
    function stop() {
      controller.abort();
      stopEnabled();
      stopFeed?.();
      stopLocal();
      stopHistory?.();
      clearTimeout(warming);
      clearTimeout(timer);
      clearTimeout(retry);
    }

    function refresh(cancel: AbortSignal) {
      background ??= createOfflineRefresh({
        registry,
        removed: signal,
        ready: Atom.make((get) => {
          const config = get(options.config(environmentId));
          if (!config || get(options.shell(environmentId)).status !== "live") return false;
          if (!config.offlineWorkspace) return true;
          const session = get(
            createEnvironmentSessionAtoms(runtime).sessionStateAtom(environmentId),
          );
          return session._tag === "Success" && !session.waiting;
        }),
        request() {
          const steps: ("drafts" | "history")[] = [];
          if (registry.get(enabled)) {
            steps.push("drafts");
            schedule(0);
          }
          if (registry.get(rows)) {
            steps.push("history");
            scheduleHistory(0);
          }
          return steps;
        },
      });
      return background.refresh(cancel);
    }
    return { stop, refresh };
  }
  const stop = registry.subscribe(
    options.catalog,
    (catalog) => {
      if (!catalog.isReady) return;
      const ids = new Set(enabledEnvironmentIds(catalog));
      for (const [id, workspace] of active)
        if (!ids.has(id)) {
          workspace.stop();
          active.delete(id);
        }
      for (const id of ids) if (!active.has(id)) active.set(id, start(id));
    },
    { immediate: true },
  );
  function dispose() {
    stop();
    for (const workspace of active.values()) workspace.stop();
    active.clear();
  }
  return {
    stop: dispose,
    refresh: (environmentId: EnvironmentId, cancel: AbortSignal) =>
      active.get(environmentId)?.refresh(cancel) ?? Promise.resolve(true),
  };
}
