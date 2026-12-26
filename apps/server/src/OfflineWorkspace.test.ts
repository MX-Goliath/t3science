import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as OfflineWorkspace from "./OfflineWorkspace.ts";
import * as SqlitePersistence from "./persistence/Sqlite.ts";
import * as ManagedProjectFolders from "./project/ManagedProjectFolders.ts";

const scratch = ProjectId.make("scratch");
const workspace = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT OR IGNORE INTO projection_projects
    (project_id,title,workspace_root,scripts_json,created_at,updated_at)
    VALUES ('scratch','No project','/scratch','[]','2026-01-01','2026-01-01')`;
  return yield* OfflineWorkspace.make;
}).pipe(
  Effect.provideService(ManagedProjectFolders.ManagedProjectFolders, {
    relocateScratchProject: Effect.die("unexpected scratch relocation"),
    scratchRoot: Effect.succeedNone,
    settledScratchRoot: Effect.succeedNone,
    ensureScratchProject: Effect.succeed({ projectId: scratch }),
    isScratchProject: (id) => Effect.succeed(id === scratch),
    folderForThread: () => Effect.succeedNone,
    namedProjectsRoot: "/projects",
    createNamedProject: () => Effect.die("unexpected project creation"),
  }),
);

it.effect("a stale device cannot overwrite or resurrect a sent draft after restart", () =>
  Effect.gen(function* () {
    const phone = yield* workspace;
    const create = {
      id: "a",
      revision: "one",
      text: "first",
      projectId: null,
      threadId: ThreadId.make("removed"),
      previous: null,
    };
    const first = yield* phone.write(create);
    assert.isNotNull(first);
    assert.deepStrictEqual(first, {
      id: "a",
      revision: "one",
      text: "first",
      projectId: scratch,
      threadId: null,
    });
    const desktop = yield* workspace;
    const [snapshot] = yield* desktop.updates.pipe(Stream.take(1), Stream.runCollect);
    assert.deepStrictEqual(snapshot, { _tag: "snapshot", drafts: [first] });
    const saved = yield* desktop.write({
      ...create,
      previous: "one",
      revision: "two",
      text: "second",
    });
    assert.deepStrictEqual(
      yield* phone.write({ ...create, previous: "one", revision: "late" }),
      saved,
    );
    yield* desktop.write({ ...create, previous: "two", revision: "gone", text: "" });
    assert.equal((yield* phone.write(create))?.text, "");
    assert.deepStrictEqual(yield* phone.updates.pipe(Stream.take(1), Stream.runCollect), [
      { _tag: "snapshot", drafts: [] },
    ]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("offline history excludes private work, attachments and unfinished responses", () =>
  Effect.gen(function* () {
    const service = yield* workspace;
    const sql = yield* SqlClient.SqlClient;
    const threadId = ThreadId.make("thread");
    const date = "2026-01-01T10:00:00.000Z";
    yield* sql`INSERT INTO orchestration_v2_projection_threads
    (thread_id,project_id,title,default_provider,provider_instance_id,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
    VALUES (${threadId},'project','thread','codex','codex','full-access','default',${date},${date},'{}')`;
    const types = [
      "user_message",
      "reasoning",
      "dynamic_tool",
      "assistant_message",
      "assistant_message",
      "assistant_message",
    ];
    for (const [ordinal, type] of types.entries()) {
      const raw = JSON.stringify({
        messageId: "message" + ordinal,
        text: "text" + ordinal,
        streaming: ordinal === 5,
        ...(ordinal === 3 ? { phase: "commentary" } : {}),
        attachments: [{ secret: "attachment" }],
      });
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
      (turn_item_id,thread_id,ordinal,type,status,updated_at,payload_json)
      VALUES (${"item" + ordinal},${threadId},${ordinal},${type},'completed',${date},${raw})`;
    }
    const [history] = yield* service.history({ threadIds: [threadId] });
    assert.deepStrictEqual(
      history?.messages.map((row) => row.text),
      ["text0", "text4"],
    );
    assert.notInclude(JSON.stringify(history), "attachment");
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("reopening a deleted thread's draft moves the text to No project once", () =>
  Effect.gen(function* () {
    const service = yield* workspace;
    const sql = yield* SqlClient.SqlClient;
    const date = "2026-01-01T10:00:00.000Z";
    const threadId = ThreadId.make("archived");
    yield* sql`INSERT INTO orchestration_v2_projection_threads
      (thread_id,project_id,title,default_provider,provider_instance_id,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES (${threadId},'scratch','thread','codex','codex','full-access','default',${date},${date},'{}')`;
    const draft = yield* service.write({
      id: "saved",
      revision: "one",
      text: "keep this",
      projectId: null,
      threadId,
      previous: null,
    });
    assert.equal(draft?.threadId, threadId);
    yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at=${date} WHERE thread_id=${threadId}`;
    const first = yield* service.updates.pipe(Stream.runHead);
    const second = yield* service.updates.pipe(Stream.runHead);
    assert.deepStrictEqual(first, second);
    const snapshot = Option.getOrThrow(first);
    assert(snapshot._tag === "snapshot");
    assert.equal(snapshot.drafts[0]?.threadId, null);
    assert.equal(snapshot.drafts[0]?.projectId, scratch);
    assert.equal(snapshot.drafts[0]?.text, "keep this");
    assert.notEqual(snapshot.drafts[0]?.revision, "one");
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
