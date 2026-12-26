import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OfflineDraft, OfflineDraftWrite } from "@t3tools/contracts/offlineWorkspace";
import * as Schema from "effect/Schema";
import { containsPastedSecret } from "../secretRequest.ts";

export interface LocalDraft {
  readonly key: string;
  readonly text: string;
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId | null;
  /** A local attachment, context or armed send must never be replaced by remote text. */
  readonly protected?: boolean;
}

export interface DraftStore {
  readonly listen: (changed: () => void) => () => void;
  readonly read: (environmentId: EnvironmentId) => LocalDraft[];
  readonly apply: (environmentId: EnvironmentId, draft: OfflineDraft, key?: string) => string;
  readonly remove: (key: string) => void;
  readonly load: (environmentId: EnvironmentId) => Promise<string | null>;
  readonly save: (environmentId: EnvironmentId, value: string) => Promise<void>;
  readonly token: () => string;
}

const Version = Schema.Struct({ revision: Schema.String, fingerprint: Schema.String });
const Binding = Schema.Struct({
  key: Schema.String,
  id: Schema.String,
  base: Schema.NullOr(Version),
  pending: Schema.optionalKey(Version),
});
type Binding = typeof Binding.Type;
const bindingsCodec = Schema.fromJsonString(Schema.Array(Binding));
const decodeBindings = Schema.decodeUnknownOption(bindingsCodec);
const encodeBindings = Schema.encodeSync(bindingsCodec);

// Persist only change detection metadata. Never put a second copy of the user's prompt in settings.
function fingerprint(local: LocalDraft | undefined) {
  if (!local?.text.trim()) return "";
  let a = 0x811c9dc5;
  let b = 5381;
  for (let i = 0; i < local.text.length; i++) {
    const code = local.text.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b, 33) ^ code;
  }
  return JSON.stringify([local.threadId ?? local.projectId, local.text.length, a, b]);
}

export function draftReplica(
  environmentId: EnvironmentId,
  store: DraftStore,
  saved: string | null,
) {
  const decoded = saved === null ? null : decodeBindings(saved);
  const links = new Map(
    (decoded?._tag === "Some" ? decoded.value : []).map((link) => [link.id, link]),
  );
  let lastSaved = saved;
  const persist = async () => {
    const value = encodeBindings([...links.values()]);
    if (value === lastSaved || (lastSaved === null && links.size === 0)) return;
    await store.save(environmentId, value);
    lastSaved = value;
  };

  function reconcile(remote: ReadonlyMap<string, OfflineDraft>) {
    const local = new Map(store.read(environmentId).map((draft) => [draft.key, draft]));
    const claimed = new Set<string>();
    const pending: OfflineDraftWrite[] = [];
    function push(draft: LocalDraft | undefined, link: Binding) {
      if (draft?.protected || (draft && draft.text.length > 256 * 1024)) return;
      // A suspended mobile app can still have a key in its draft while the paste dialog is open.
      if (draft && containsPastedSecret(draft.text)) return;
      const stamp = fingerprint(draft);
      const next =
        link.pending?.fingerprint === stamp
          ? link.pending
          : { revision: store.token(), fingerprint: stamp };
      links.set(link.id, { ...link, pending: next });
      pending.push({
        id: link.id,
        revision: next.revision,
        previous: link.base?.revision ?? null,
        projectId: draft?.projectId ?? null,
        threadId: draft?.threadId ?? null,
        text: next.fingerprint ? (draft?.text ?? "") : "",
      });
    }
    function accept(draft: OfflineDraft, previous?: LocalDraft) {
      const key = store.apply(environmentId, draft, previous?.key);
      const current = store.read(environmentId).find((row) => row.key === key);
      if (!current) return;
      claimed.add(key);
      links.set(draft.id, {
        key,
        id: draft.id,
        base: { revision: draft.revision, fingerprint: fingerprint(current) },
      });
    }
    for (const [id, link] of links) {
      const here = local.get(link.key);
      const there = remote.get(id);
      const stamp = fingerprint(here);
      // A server reply or a reconnect snapshot may be the first acknowledgement of a write.
      const base =
        link.pending && there?.revision === link.pending.revision ? link.pending : link.base;
      if (!there) {
        if (base === null && stamp) {
          claimed.add(link.key);
          if (link.pending && link.pending.fingerprint !== stamp) {
            links.delete(id);
            push(here, { key: link.key, id: store.token(), base: null });
          } else push(here, link);
        } else {
          links.delete(id);
          if (here && !here.protected && stamp === base?.fingerprint) {
            store.remove(link.key);
            claimed.add(link.key);
          }
        }
        continue;
      }
      if (base?.revision === there.revision) {
        claimed.add(link.key);
        const current = { key: link.key, id, base };
        links.set(id, current);
        if (here?.protected) push(undefined, current);
        else if (stamp !== base.fingerprint) push(here, current);
        else if (
          here &&
          ((here.threadId && !there.threadId) ||
            (!here.threadId && !here.projectId && there.projectId))
        )
          accept(there, here);
        continue;
      }
      if (here && !here.protected && (stamp === base?.fingerprint || here.text === there.text)) {
        claimed.add(link.key);
        accept(there, here);
      } else {
        // Both editors changed. The occupied composer keeps the local version, and
        // the other version opens as another new draft in the same project.
        links.delete(id);
      }
    }
    for (const draft of remote.values()) {
      if (!links.has(draft.id)) accept(draft);
    }
    for (const here of local.values()) {
      if (!claimed.has(here.key) && here.text.trim() && !here.protected) {
        push(here, { key: here.key, id: store.token(), base: null });
      }
    }
    return pending;
  }
  // A creation may have landed and then been sent on another device before its
  // acknowledgement arrived. A snapshot omits deleted rows, but a retry returns one.
  function retire(input: OfflineDraftWrite) {
    const link = links.get(input.id);
    if (!link || link.base || !link.pending) return;
    const here = store.read(environmentId).find((row) => row.key === link.key);
    if (here && !here.protected && fingerprint(here) === link.pending.fingerprint)
      store.remove(link.key);
    links.delete(input.id);
  }
  return { reconcile, persist, retire };
}
