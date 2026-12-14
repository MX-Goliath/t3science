import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  installOfflineWorkspace,
  type DraftStore,
  type LocalDraft,
} from "@t3tools/client-runtime/state/offline-workspace";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { connectionAtomRuntime } from "../connection/runtime.ts";
import { onAppStateChange } from "../platform/deviceSignals.ts";
import { composerAttachmentsAtom, readDraftAttachments } from "./composerAttachments.ts";
import { randomUUID, t3Platform } from "../platform/native.ts";
import {
  composerState,
  setDraftProject,
  clearComposerDraft,
  readComposerDraft,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
  flushNitroDrafts,
} from "./composerDrafts.ts";
import { environmentCatalog, environmentShell } from "./environments.ts";
import { newChatDraftAtom, updateNewChat } from "./newChat.ts";
import { appAtomRegistry } from "./registry.ts";
import { serverEnvironment } from "./server.ts";

export const OFFLINE_SCRATCH_ID = ProjectId.make("t3science-offline-scratch");
const file = (id: string) => `draft-sync-v1-${encodeURIComponent(id)}.json`;
const store: DraftStore = {
  token: randomUUID,
  listen(changed) {
    const stopDrafts = appAtomRegistry.subscribe(composerState, changed);
    const stopAttachments = appAtomRegistry.subscribe(composerAttachmentsAtom, changed);
    return () => {
      stopDrafts();
      stopAttachments();
    };
  },
  read(environmentId) {
    const rows: LocalDraft[] = [];
    for (const [key, draft] of Object.entries(appAtomRegistry.get(composerState).drafts)) {
      const ref = parseScopedThreadKey(key);
      if (ref?.environmentId !== environmentId) continue;
      rows.push({
        key,
        text: draft.text,
        threadId: draft.projectId ? null : ref.threadId,
        projectId: draft.projectId === OFFLINE_SCRATCH_ID ? null : (draft.projectId ?? null),
        protected: draft.records.length > 0 || readDraftAttachments(key).length > 0,
      });
    }
    return rows;
  },
  apply(environmentId, draft, key) {
    const threadKey = draft.threadId
      ? scopedThreadKey({ environmentId, threadId: draft.threadId })
      : null;
    if (threadKey && (key === threadKey || !key)) {
      const current = readComposerDraft(threadKey);
      if (
        key ||
        (!current.text.trim() && !current.records.length && !readDraftAttachments(threadKey).length)
      ) {
        setComposerDraftText(threadKey, draft.text);
        return threadKey;
      }
    }
    if (!draft.projectId) throw new Error("Missing draft project");
    const existing = key && readComposerDraft(key).projectId;
    if (key && !existing) clearComposerDraft(key);
    const target =
      existing && key
        ? key
        : scopedThreadKey({ environmentId, threadId: ThreadId.make(randomUUID()) });
    setDraftProject(target, draft.projectId);
    setComposerDraftText(target, draft.text);
    const active = appAtomRegistry.get(newChatDraftAtom);
    if (
      active &&
      active.environmentId === environmentId &&
      active.threadId === parseScopedThreadKey(target)?.threadId &&
      active.projectId !== draft.projectId
    )
      updateNewChat({ projectId: draft.projectId });
    return target;
  },
  remove(key) {
    setComposerDraftText(key, "");
  },
  async load(id) {
    await waitForComposerDraftsLoaded();
    return (await t3Platform().readCacheFile(file(id))) ?? null;
  },
  async save(id, value) {
    await flushNitroDrafts();
    await t3Platform().writeCacheFile(file(id), value);
  },
};

export const savedChatsAtom = Atom.make((get) => {
  const catalog = get(environmentCatalog.catalogValueAtom);
  return Object.entries(get(composerState).drafts).flatMap(([key, draft]) => {
    const ref = parseScopedThreadKey(key);
    if (
      !ref ||
      !draft.projectId ||
      !draft.text.trim() ||
      !catalog.entries.get(ref.environmentId)?.enabled
    )
      return [];
    return [
      {
        ...ref,
        key,
        projectId: draft.projectId,
        title: draft.text.trim().split("\n")[0] ?? "",
        branch: null,
        failure: undefined,
      },
    ];
  });
});
export type SavedChat = Atom.Type<typeof savedChatsAtom>[number];

export function resumeSavedChat(chat: SavedChat) {
  appAtomRegistry.set(newChatDraftAtom, {
    threadId: chat.threadId,
    environmentId: chat.environmentId,
    projectId: chat.projectId,
    workspaceMode: null,
    baseBranch: null,
    startFromOrigin: null,
    repositories: null,
  });
}
export function installDraftSync() {
  void waitForComposerDraftsLoaded();
  const stopState = onAppStateChange((state) => {
    if (state === "background") void flushNitroDrafts();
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
    stopState();
    stopSync();
  };
}
