import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  installOfflineWorkspace,
  type DraftStore,
  type LocalDraft,
} from "@t3tools/client-runtime/state/offline-workspace";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { connectionAtomRuntime } from "../connection/runtime.ts";
import { composerAttachmentsAtom, readDraftAttachments } from "./composerAttachments.ts";
import { readDocumentFileMovedFromCache } from "../platform/documentFile.ts";
import { randomUUID, t3Platform } from "../platform/native.ts";
import {
  composerDraftsAtom,
  setNewChatTarget,
  isQueuedEditDraftKey,
  clearComposerDraft,
  readComposerDraft,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
  flushComposerDrafts,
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
    const stopDrafts = appAtomRegistry.subscribe(composerDraftsAtom, changed);
    const stopAttachments = appAtomRegistry.subscribe(composerAttachmentsAtom, changed);
    return () => {
      stopDrafts();
      stopAttachments();
    };
  },
  read(environmentId) {
    const rows: LocalDraft[] = [];
    for (const [key, draft] of Object.entries(appAtomRegistry.get(composerDraftsAtom))) {
      if (isQueuedEditDraftKey(key)) continue;
      const ref = parseScopedThreadKey(key);
      if (ref?.environmentId !== environmentId) continue;
      rows.push({
        key,
        text: draft.text,
        threadId: draft.newChat?.projectId ? null : ref.threadId,
        projectId:
          draft.newChat?.projectId === OFFLINE_SCRATCH_ID
            ? null
            : (draft.newChat?.projectId ?? null),
        protected:
          Boolean(draft.newChatPicks?.attachments.length || draft.files?.attachments.length) ||
          draft.records.length > 0 ||
          readDraftAttachments(key).length > 0,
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
        (!current.text.trim() &&
          !current.records.length &&
          !current.files?.attachments.length &&
          !readDraftAttachments(threadKey).length)
      ) {
        setComposerDraftText(threadKey, draft.text);
        return threadKey;
      }
    }
    if (!draft.projectId) throw new Error("Missing draft project");
    const existing = key && readComposerDraft(key).newChat?.projectId;
    if (key && !existing) clearComposerDraft(key);
    const target =
      existing && key
        ? key
        : scopedThreadKey({ environmentId, threadId: ThreadId.make(randomUUID()) });
    const ref = parseScopedThreadKey(target);
    if (!ref) throw new Error("Missing draft target");
    const previous = readComposerDraft(target);
    setNewChatTarget(
      {
        workspaceMode: null,
        baseBranch: null,
        startFromOrigin: null,
        repositories: null,
        ...(previous.newChat?.projectId === draft.projectId ? previous.newChat : ref),
        projectId: draft.projectId,
      },
      previous.newChatPicks ?? { attachments: [] },
    );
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
    return (await readDocumentFileMovedFromCache(t3Platform(), file(id))) ?? null;
  },
  async save(id, value) {
    await flushComposerDrafts({ forSync: true });
    await t3Platform().writeDocumentFile(file(id), value);
  },
};

export function installDraftSync() {
  void waitForComposerDraftsLoaded();
  const stopSync = installOfflineWorkspace({
    runtime: connectionAtomRuntime,
    registry: appAtomRegistry,
    store,
    prefetch: true,
    catalog: environmentCatalog.catalogValueAtom,
    config: serverEnvironment.configValueAtom,
    shell: environmentShell.stateValueAtom,
  });
  return stopSync;
}
