import { AppState } from "react-native";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  installOfflineWorkspace,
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

export function installDraftSync() {
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "background") void flushComposerDrafts().catch(() => undefined);
  });
  const stopSync = installOfflineWorkspace({
    runtime: connectionAtomRuntime,
    registry: appAtomRegistry,
    store,
    prefetch: true,
    catalog: environmentCatalog.catalogValueAtom,
    config: serverEnvironment.configValueAtom,
    shell: environmentShell.stateValueAtom,
  });
  return () => {
    stopSync();
    subscription.remove();
  };
}
