import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  installOfflineWorkspace,
  type DraftStore,
  type LocalDraft,
} from "@t3tools/client-runtime/state/offline-workspace";
import {
  DraftId,
  composerDraftHasUserContent,
  draftLedgerKey,
  flushOfflineDrafts,
  useComposerDraftStore,
} from "../composerDraftStore";
import { hasPendingKeys, onPendingKeysChanged } from "../components/chat/pendingKeys";
import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { newDraftId, newThreadId } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { serverEnvironment } from "./server";
import { environmentShell } from "./shell";

const store: DraftStore = {
  token: newDraftId,
  listen(changed) {
    const stopKeys = onPendingKeysChanged(changed);
    const stopDrafts = useComposerDraftStore.subscribe((next, previous) => {
      if (
        next.draftsByThreadKey !== previous.draftsByThreadKey ||
        next.draftThreadsByThreadKey !== previous.draftThreadsByThreadKey
      )
        changed();
    });
    return () => {
      stopKeys();
      stopDrafts();
    };
  },
  read(environmentId) {
    const state = useComposerDraftStore.getState();
    const rows: LocalDraft[] = [];
    for (const [key, draft] of Object.entries(state.draftsByThreadKey)) {
      const session = state.draftThreadsByThreadKey[key];
      const ref = session ? null : parseScopedThreadKey(key);
      if ((session?.environmentId ?? ref?.environmentId) !== environmentId || session?.promotedTo)
        continue;
      rows.push({
        key,
        text: draft.prompt,
        projectId: session?.projectId ?? null,
        threadId: ref?.threadId ?? null,
        protected: hasPendingKeys(key) || composerDraftHasUserContent({ ...draft, prompt: "" }),
      });
    }
    return rows;
  },
  apply(environmentId, draft, key) {
    const state = useComposerDraftStore.getState();
    const ref = draft.threadId ? { environmentId, threadId: draft.threadId } : null;
    if (
      ref &&
      (key === scopedThreadKey(ref) ||
        (!key &&
          !hasPendingKeys(scopedThreadKey(ref)) &&
          !composerDraftHasUserContent(state.getComposerDraft(ref))))
    ) {
      state.setPrompt(ref, draft.text);
      return scopedThreadKey(ref);
    }
    if (!draft.projectId) throw new Error("Missing draft project");
    const existing = key && state.draftThreadsByThreadKey[key];
    if (key && !existing) store.remove(key);
    const id = existing ? DraftId.make(key) : newDraftId();
    if (!existing || existing.projectId !== draft.projectId)
      state.setProjectDraftThreadId({ environmentId, projectId: draft.projectId }, id, {
        threadId: existing ? existing.threadId : newThreadId(),
        environmentSelection: "manual",
      });
    state.setPrompt(id, draft.text);
    return id;
  },
  remove(key) {
    const state = useComposerDraftStore.getState();
    const ref = parseScopedThreadKey(key);
    if (ref) state.setPrompt(ref, "");
    else state.clearDraftThread(DraftId.make(key));
  },
  load: (id) => Promise.resolve(localStorage.getItem(draftLedgerKey(id))),
  save(id, value) {
    flushOfflineDrafts();
    localStorage.setItem(draftLedgerKey(id), value);
    return Promise.resolve();
  },
};

export function installDraftSync() {
  return installOfflineWorkspace({
    runtime: connectionAtomRuntime,
    registry: appAtomRegistry,
    store,
    prefetch: false,
    catalog: environmentCatalog.catalogValueAtom,
    config: serverEnvironment.configValueAtom,
    shell: environmentShell.stateValueAtom,
  });
}
