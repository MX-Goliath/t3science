import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type OfflineDraft } from "@t3tools/contracts/offlineWorkspace";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "vite-plus/test";
import { draftReplica, type DraftStore, type LocalDraft } from "./offlineDrafts.ts";
import { createOfflineRefresh } from "./offlineRefresh.ts";

const environmentId = EnvironmentId.make("home");
const threadId = ThreadId.make("conversation");
const projectId = ProjectId.make("project");

it("keeps background work alive until drafts are durable even when history fails", async () => {
  const registry = AtomRegistry.make();
  const ready = Atom.make(false);
  const removed = new AbortController();
  const wake = new AbortController();
  const started = Promise.withResolvers<void>();
  const refresh = createOfflineRefresh({
    registry,
    ready,
    removed: removed.signal,
    request() {
      started.resolve();
      return ["drafts", "history"];
    },
  });
  try {
    const finished: boolean[] = [];
    const pending = refresh.refresh(wake.signal).then((ok) => finished.push(ok));
    refresh.settled("drafts", true);
    registry.set(ready, true);
    await started.promise;
    refresh.settled("history", false);
    await Promise.resolve();
    expect(finished).toEqual([]);
    refresh.settled("drafts", true);
    await pending;
    expect(finished).toEqual([false]);

    const retry = refresh.refresh(wake.signal);
    wake.abort();
    expect(await retry).toBe(false);
    const next = refresh.refresh(new AbortController().signal);
    refresh.settled("drafts", true);
    refresh.settled("history", true);
    expect(await next).toBe(true);
  } finally {
    registry.dispose();
  }
});

function client() {
  let n = 0;
  let ledger: string | null = null;
  const local = new Map<string, LocalDraft>();
  const store: DraftStore = {
    token: () => String(++n),
    read: () => [...local.values()],
    listen: () => () => {},
    load: () => Promise.resolve(ledger),
    save: (_, value) => {
      ledger = value;
      return Promise.resolve();
    },
    remove: (key) => local.delete(key),
    apply: (_, row, existing) => {
      const key =
        existing ?? (row.threadId && !local.has(row.threadId) ? row.threadId : "new-" + row.id);
      local.set(key, {
        key,
        text: row.text,
        projectId: row.projectId,
        threadId: key === threadId ? threadId : null,
      });
      return key;
    },
  };
  return {
    local,
    open: () => draftReplica(environmentId, store, ledger),
    type: (text: string) => local.set(threadId, { key: threadId, text, projectId: null, threadId }),
  };
}

it("resumes a write after losing its acknowledgement without duplicating subsequent offline edits", async () => {
  const phone = client();
  phone.type("at home");
  const replica = phone.open();
  const first = replica.reconcile(new Map())[0]!;
  await replica.persist();
  phone.type("updated outside");
  const reconnected = phone.open();
  const remote = new Map<string, OfflineDraft>([[first.id, { ...first, projectId }]]);
  const next = reconnected.reconcile(remote);
  expect(next).toEqual([
    expect.objectContaining({ id: first.id, previous: first.revision, text: "updated outside" }),
  ]);
  remote.set(first.id, { ...next[0]!, projectId });
  expect(reconnected.reconcile(remote)).toEqual([]);
  await reconnected.persist();
  phone.local.clear();
  expect(phone.open().reconcile(remote)).toEqual([
    expect.objectContaining({ id: first.id, previous: next[0]!.revision, text: "" }),
  ]);
});

it("keeps both edits when a desktop and a disconnected phone type in the same composer", async () => {
  const desktop = client();
  const first = { id: "phone", revision: "v1", projectId, threadId, text: "first" };
  const replica = desktop.open();
  expect(replica.reconcile(new Map([[first.id, first]]))).toEqual([]);
  await replica.persist();
  desktop.type("desktop edit");
  const remote = new Map([[first.id, { ...first, revision: "v2", text: "phone edit" }]]);
  const next = desktop.open();
  const writes = next.reconcile(remote);
  expect([...desktop.local.values()].map((row) => row.text)).toEqual([
    "desktop edit",
    "phone edit",
  ]);
  expect(writes).toEqual([
    expect.objectContaining({ threadId, text: "desktop edit", previous: null }),
  ]);
  remote.set(writes[0]!.id, { ...writes[0]!, threadId, projectId });
  expect(next.reconcile(remote)).toEqual([]);
  remote.delete("phone");
  expect(next.reconcile(remote)).toEqual([]);
  expect([...desktop.local.values()].map((row) => row.text)).toEqual(["desktop edit"]);
});

it("preserves offline edits if a second device already sent the previous version", () => {
  const phone = client();
  const first = { id: "desktop", revision: "v1", projectId, threadId, text: "first" };
  const replica = phone.open();
  replica.reconcile(new Map([[first.id, first]]));
  phone.type("unseen followup");
  const pending = replica.reconcile(new Map());
  expect(pending).toEqual([expect.objectContaining({ text: "unseen followup", previous: null })]);
  expect(phone.local.get(threadId)?.text).toBe("unseen followup");
});

it("retires an unacknowledged creation already sent elsewhere, preserving later typing", async () => {
  const phone = client();
  phone.type("initial");
  const replica = phone.open();
  const first = replica.reconcile(new Map())[0]!;
  await replica.persist();
  const reconnected = phone.open();
  const retry = reconnected.reconcile(new Map())[0]!;
  expect(retry).toEqual(first);
  reconnected.retire(retry);
  expect(reconnected.reconcile(new Map())).toEqual([]);
  expect(phone.local.size).toBe(0);
  phone.type("later");
  const changed = phone.open().reconcile(new Map())[0]!;
  expect(changed.id).not.toBe(first.id);
  expect(changed.text).toBe("later");
});

it("withdraws plain text when it acquires a local attachment, preserving the local draft", () => {
  const phone = client();
  const replica = phone.open();
  const draft = { id: "one", revision: "a", text: "see attached", projectId, threadId };
  const remote = new Map([[draft.id, draft]]);
  replica.reconcile(remote);
  phone.local.set(threadId, { ...phone.local.get(threadId)!, protected: true });
  expect(replica.reconcile(remote)).toEqual([
    expect.objectContaining({ id: "one", text: "", previous: "a" }),
  ]);
  expect(replica.reconcile(new Map())).toEqual([]);
  expect(phone.local.get(threadId)?.text).toBe("see attached");
});

it("keeps a recognized key out of sync while the mobile paste dialog is open", () => {
  const phone = client();
  const replica = phone.open();
  const key = "sk-or-v1-" + "a".repeat(64);
  phone.type(`prefix${key}suffix.`);
  expect(replica.reconcile(new Map())).toEqual([]);
  const draft = { id: "one", revision: "a", text: "original", projectId, threadId };
  const remote = new Map([[draft.id, draft]]);
  phone.local.clear();
  replica.reconcile(remote);
  phone.type(`original\nAPI_KEY="${key}"`);
  expect(replica.reconcile(remote)).toEqual([]);
  phone.type("original with a saved reference");
  expect(replica.reconcile(remote)).toEqual([
    expect.objectContaining({ previous: "a", text: "original with a saved reference" }),
  ]);
});
