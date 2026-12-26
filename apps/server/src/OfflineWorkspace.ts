import { type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  OfflineDraft,
  type OfflineDraftUpdate,
  type OfflineDraftWrite,
  type OfflineHistory,
  OfflineMessage,
  OfflineWorkspaceError,
} from "@t3tools/contracts/offlineWorkspace";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SqlClient from "effect/sql/SqlClient";
import * as ManagedProjectFolders from "./project/ManagedProjectFolders.ts";

export class OfflineWorkspace extends Context.Service<
  OfflineWorkspace,
  {
    readonly updates: Stream.Stream<OfflineDraftUpdate, OfflineWorkspaceError>;
    readonly write: (
      input: OfflineDraftWrite,
    ) => Effect.Effect<OfflineDraft | null, OfflineWorkspaceError>;
    readonly history: (input: {
      readonly threadIds: readonly ThreadId[];
    }) => Effect.Effect<readonly OfflineHistory[], OfflineWorkspaceError>;
  }
>()("t3/OfflineWorkspace") {}

const decodeDrafts = Schema.decodeUnknownEffect(Schema.Array(OfflineDraft));
const decodeMessages = Schema.decodeUnknownEffect(Schema.Array(OfflineMessage));

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const changes = yield* SubscriptionRef.make<OfflineDraft | null>(null);
  const lock = yield* Semaphore.make(1);
  // Keep the fork's private data independent of the upstream migration numbering.
  const initialize = yield* Effect.cached(
    sql`
    CREATE TABLE IF NOT EXISTS science_composer_drafts (
      id TEXT PRIMARY KEY, revision TEXT NOT NULL, project_id TEXT, thread_id TEXT, text TEXT NOT NULL
    )`.pipe(Effect.asVoid),
  );
  const columns = sql.literal(
    'id, revision, project_id AS "projectId", thread_id AS "threadId", text',
  );

  const save = Effect.fn("OfflineWorkspace.write")(
    function* (input: OfflineDraftWrite) {
      yield* initialize;
      const [existing] = yield* decodeDrafts(
        yield* sql`SELECT ${columns} FROM science_composer_drafts WHERE id = ${input.id}`,
      );
      if ((existing?.revision ?? null) !== input.previous || existing?.text === "")
        return existing ?? null;
      let { projectId, threadId } = input;
      if (input.text) {
        if (threadId) {
          const [target] = yield* sql<{ projectId: OfflineDraft["projectId"] }>`
          SELECT t.project_id AS "projectId" FROM orchestration_v2_projection_threads t
          JOIN projection_projects p ON p.project_id = t.project_id AND p.deleted_at IS NULL
          WHERE t.thread_id = ${threadId} AND t.deleted_at IS NULL AND t.archived_at IS NULL`;
          projectId = target?.projectId ?? null;
        } else if (
          projectId &&
          !(yield* sql`SELECT 1 FROM projection_projects WHERE project_id = ${projectId} AND deleted_at IS NULL`)
            .length
        ) {
          projectId = null;
        }
        if (!projectId) {
          projectId = (yield* folders.ensureScratchProject).projectId;
          threadId = null;
        }
      }
      const draft = {
        id: input.id,
        revision: input.revision,
        text: input.text,
        projectId,
        threadId,
      };
      // Empty rows retain only the last revision, so a retried creation cannot resurrect a sent draft.
      yield* sql`INSERT INTO science_composer_drafts(id, revision, project_id, thread_id, text)
        VALUES (${draft.id}, ${draft.revision}, ${projectId}, ${threadId}, ${draft.text})
        ON CONFLICT(id) DO UPDATE SET revision=excluded.revision, project_id=excluded.project_id,
          thread_id=excluded.thread_id, text=excluded.text`;
      yield* SubscriptionRef.set(changes, draft);
      return draft;
    },
    Effect.uninterruptible,
    Effect.mapError((cause) => new OfflineWorkspaceError({ operation: "write", cause })),
  );

  const write = (input: OfflineDraftWrite) => lock.withPermits(1)(save(input));

  const snapshot = Effect.fn("OfflineWorkspace.snapshot")(
    function* () {
      yield* initialize;
      // A project or thread can disappear between two sessions without a new edit.
      const moved = yield* sql<OfflineDraftWrite>`
        SELECT d.id, d.revision AS previous, lower(hex(randomblob(16))) AS revision,
          d.text, d.project_id AS "projectId", d.thread_id AS "threadId"
        FROM science_composer_drafts d
        LEFT JOIN projection_projects p ON p.project_id=d.project_id AND p.deleted_at IS NULL
        LEFT JOIN orchestration_v2_projection_threads t
          ON t.thread_id=d.thread_id AND t.deleted_at IS NULL AND t.archived_at IS NULL
        WHERE d.text <> '' AND (p.project_id IS NULL OR
          (d.thread_id IS NOT NULL AND (t.thread_id IS NULL OR t.project_id <> d.project_id)))`;
      // An unavailable scratch folder must not prevent delivery of other drafts.
      for (const draft of moved) yield* Effect.ignore(save(draft));
      return yield* decodeDrafts(
        yield* sql`SELECT ${columns} FROM science_composer_drafts WHERE text <> ''`,
      );
    },
    lock.withPermits(1),
    Effect.mapError((cause) => new OfflineWorkspaceError({ operation: "read", cause })),
  );

  const updates = Stream.suspend(() => {
    let first = true;
    return SubscriptionRef.changes(changes).pipe(
      Stream.mapEffect((draft): Effect.Effect<OfflineDraftUpdate, OfflineWorkspaceError> => {
        if (!first && draft) return Effect.succeed({ _tag: "change", draft });
        first = false;
        return snapshot().pipe(Effect.map((drafts) => ({ _tag: "snapshot" as const, drafts })));
      }),
    );
  });

  const history = Effect.fn("OfflineWorkspace.history")(
    function* ({ threadIds }: { readonly threadIds: readonly ThreadId[] }) {
      return yield* Effect.forEach(threadIds, (threadId) =>
        Effect.gen(function* () {
          const rows = yield* sql`
        SELECT turn_item_id AS id, json_extract(payload_json,'$.messageId') AS "messageId",
          run_id AS "runId", type, ordinal, updated_at AS "updatedAt",
          substr(json_extract(payload_json,'$.text'),1,32769) AS text
        FROM orchestration_v2_projection_turn_items
        WHERE thread_id=${threadId} AND type IN ('user_message','assistant_message')
          AND coalesce(json_extract(payload_json,'$.phase'),'final_answer') = 'final_answer'
          AND coalesce(json_extract(payload_json,'$.streaming'),0) = 0
          AND coalesce(json_extract(payload_json,'$.workflowScript'),0) = 0
          AND json_extract(payload_json,'$.text') <> ''
          AND EXISTS (SELECT 1 FROM orchestration_v2_projection_threads
            WHERE thread_id=${threadId} AND deleted_at IS NULL AND archived_at IS NULL)
        ORDER BY ordinal DESC LIMIT 20`;
          const messages = [];
          let remaining = 96 * 1024;
          for (const row of yield* decodeMessages(rows)) {
            const limit = Math.min(remaining, 32768);
            const text = row.text.length > limit ? row.text.slice(0, limit) + "…" : row.text;
            messages.push({ ...row, text });
            remaining -= text.length;
            if (remaining <= 0) break;
          }
          return { threadId, messages: messages.reverse() };
        }),
      );
    },
    Effect.mapError((cause) => new OfflineWorkspaceError({ operation: "history", cause })),
  );
  return OfflineWorkspace.of({ updates, write, history });
});
