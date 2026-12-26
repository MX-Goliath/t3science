import { AppState, Platform } from "react-native";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import {
  enabledEnvironmentIds,
  type EnvironmentCatalogState,
} from "@t3tools/client-runtime/state/connections";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  createOfflineWorkspace,
  type DraftStore,
  type LocalDraft,
} from "@t3tools/client-runtime/state/offline-workspace";
import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { writeFileAtomically } from "../lib/atomic-file";
import { scopedThreadKey } from "../lib/scopedEntities";
import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "./atom-registry";
import { serverEnvironment } from "./server";
import { environmentShell } from "./shell";
import {
  clearComposerDraft,
  clearComposerDraftContent,
  composerDraftsAtom,
  createNewTaskDraft,
  flushComposerDrafts,
  getComposerDraftSnapshot,
  isNewTaskDraftKey,
  retargetNewTaskDraft,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "./use-composer-drafts";
import { OFFLINE_SCRATCH_ID } from "./offlineScratch";

import { draftLedger } from "./offlineDraftLedger";
import { scheduleDraftSync } from "./backgroundDraftSync";

const store: DraftStore = {
  token: uuidv4,
  listen: (changed) => appAtomRegistry.subscribe(composerDraftsAtom, changed),
  read(environmentId) {
    const rows: LocalDraft[] = [];
    for (const [key, draft] of Object.entries(appAtomRegistry.get(composerDraftsAtom))) {
      const stamp = isNewTaskDraftKey(key) ? draft.project : undefined;
      const ref = stamp ? null : parseScopedThreadKey(key);
      if ((stamp?.environmentId ?? ref?.environmentId) !== environmentId) continue;
      rows.push({
        key,
        text: draft.text,
        projectId: stamp?.projectId === OFFLINE_SCRATCH_ID ? null : (stamp?.projectId ?? null),
        threadId: ref?.threadId ?? null,
        protected: !!draft.context || draft.attachments.length > 0,
      });
    }
    return rows;
  },
  apply(environmentId, draft, key) {
    const threadKey = draft.threadId ? scopedThreadKey(environmentId, draft.threadId) : null;
    if (threadKey && (key === threadKey || !key)) {
      const current = getComposerDraftSnapshot(threadKey);
      if (key || (!current.text.trim() && !current.context && !current.attachments.length)) {
        setComposerDraftText(threadKey, draft.text);
        return threadKey;
      }
    }
    if (!draft.projectId) throw new Error("Missing draft project");
    const project = { environmentId, projectId: draft.projectId };
    if (key && !isNewTaskDraftKey(key)) store.remove(key);
    const target = key && isNewTaskDraftKey(key) ? key : createNewTaskDraft(project);
    if (getComposerDraftSnapshot(target).project?.projectId !== draft.projectId)
      retargetNewTaskDraft(target, project);
    setComposerDraftText(target, draft.text);
    return target;
  },
  remove(key) {
    if (isNewTaskDraftKey(key)) clearComposerDraft(key);
    else clearComposerDraftContent(key);
  },
  async load(id) {
    await waitForComposerDraftsLoaded();
    const file = await draftLedger(id);
    return file.exists ? file.text() : null;
  },
  async save(id, value) {
    await flushComposerDrafts();
    await writeFileAtomically(await draftLedger(id), value);
  },
};

function startWorkspace(registry: AtomRegistry.AtomRegistry) {
  const sync = createOfflineWorkspace({
    runtime: connectionAtomRuntime,
    registry,
    store,
    prefetch: true,
    catalog: registry === appAtomRegistry ? catalog : backgroundCatalog,
    config: serverEnvironment.configValueAtom,
    shell: environmentShell.stateValueAtom,
  });
  return { ...sync, registry };
}

let workspace: ReturnType<typeof startWorkspace> | undefined;
let mounted = false;
let workers = 0;

// Config subscriptions normally outlive their readers by five minutes. Android
// suspends those timers after a headless task, so explicitly close its scope.
function releaseWorkspace() {
  if (workers > 0 || !workspace) return;
  if (workspace.registry === appAtomRegistry && mounted) return;
  workspace.stop();
  if (workspace.registry !== appAtomRegistry) workspace.registry.dispose();
  workspace = mounted ? startWorkspace(appAtomRegistry) : undefined;
}

const catalog = environmentCatalog.catalogValueAtom;
const backgroundCatalog = Atom.make((get): EnvironmentCatalogState => {
  const state = get(catalog);
  return {
    isReady: state.isReady,
    entries: new Map(
      [...state.entries].filter(([, entry]) => entry.target._tag === "BearerConnectionTarget"),
    ),
  };
});

export async function refreshDraftsInBackground(signal: AbortSignal) {
  workspace ??= startWorkspace(AtomRegistry.make());
  const { registry, refresh } = workspace;
  workers++;
  try {
    const servers = await new Promise<EnvironmentCatalogState | null>((resolve) => {
      const read = () => {
        const state = registry.get(backgroundCatalog);
        if (!state.isReady && !signal.aborted) return;
        stop();
        signal.removeEventListener("abort", read);
        resolve(signal.aborted ? null : state);
      };
      const stop = registry.subscribe(backgroundCatalog, read);
      signal.addEventListener("abort", read);
      read();
    });
    if (!servers) return false;
    const ids = [...enabledEnvironmentIds(servers)];
    if (!ids.length) scheduleDraftSync(false);
    const results = await Promise.all(
      ids.map(async (id) => {
        if (registry === appAtomRegistry) {
          await runAtomCommand(registry, environmentCatalog.retryNow, id, {
            signal,
            reportFailure: false,
          });
        }
        return refresh(id, signal);
      }),
    );
    await flushComposerDrafts();
    return results.every(Boolean);
  } finally {
    workers--;
    releaseWorkspace();
  }
}

export function installDraftSync() {
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "background") void flushComposerDrafts().catch(() => undefined);
  });
  mounted = true;
  workspace ??= startWorkspace(appAtomRegistry);
  let enabled: boolean | undefined;
  let unschedule: (() => void) | undefined;
  const stop =
    Platform.OS === "android" &&
    appAtomRegistry.subscribe(
      backgroundCatalog,
      (state) => {
        if (!state.isReady) return;
        const next = !enabledEnvironmentIds(state).next().done;
        if (next === enabled) return;
        enabled = next;
        unschedule?.();
        unschedule = scheduleDraftSync(next);
      },
      { immediate: true },
    );
  return () => {
    if (stop) stop();
    unschedule?.();
    mounted = false;
    releaseWorkspace();
    subscription.remove();
  };
}
