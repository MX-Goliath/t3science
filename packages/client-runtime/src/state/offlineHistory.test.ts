import { assert, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { offlineThreads, withOfflineHistory } from "./offlineHistory.ts";
import {
  v2Now,
  v2Projection,
  v2ShellSnapshot,
  v2ThreadId,
  v2ThreadShell,
} from "./orchestrationV2TestFixtures.ts";
import { EnvironmentQueryStore } from "./queryPersistence.ts";
import { EMPTY_SHELL_STATE } from "./shell.ts";
import { EMPTY_ENVIRONMENT_THREAD_STATE, type EnvironmentThreadState } from "./threadState.ts";

it("keeps pinned threads in addition to the most recent twenty in each project", () => {
  const threads = Array.from({ length: 24 }, (_, i) => ({
    ...v2ThreadShell,
    id: ThreadId.make(`thread-${i}`),
    updatedAt: DateTime.add(v2Now, { minutes: i }),
    ...(i === 0 ? { pinnedAt: v2Now } : {}),
    ...(i === 23 ? { archivedAt: v2Now } : {}),
  }));
  const rows = offlineThreads([
    ...threads,
    { ...v2ThreadShell, projectId: ProjectId.make("other") },
  ]);
  assert.equal(rows.length, 22);
  assert.includeMembers(
    rows.map((t) => t.threadId),
    [v2ThreadId, threads[0]!.id, threads[3]!.id, threads[22]!.id],
  );
  assert.notInclude(
    rows.map((t) => t.threadId),
    threads[2]!.id,
  );
});

it.effect("restores text before a connection is available without advancing the live cursor", () =>
  Effect.gen(function* () {
    const environmentId = EnvironmentId.make("home");
    const cache = new Map([
      ["offline-history:index", JSON.stringify([{ threadId: v2ThreadId, slot: 0, stamp: "one" }])],
      [
        "offline-history:page:0",
        JSON.stringify({
          threadId: v2ThreadId,
          messages: [
            {
              id: "item",
              messageId: "message",
              runId: null,
              type: "assistant_message",
              ordinal: 0,
              text: "last answer",
              updatedAt: "2026-06-20T00:00:00.000Z",
            },
          ],
        }),
      ],
    ]);
    const runtime = Atom.runtime(
      Layer.succeed(EnvironmentQueryStore, {
        load: (id, key) =>
          Effect.succeed(Option.fromNullishOr(id === environmentId ? cache.get(key) : undefined)),
        save: () => Effect.die("unexpected cache write"),
      }),
    );
    const live = Atom.make(
      AsyncResult.success<EnvironmentThreadState>(EMPTY_ENVIRONMENT_THREAD_STATE),
    );
    const shell = Atom.make({ ...EMPTY_SHELL_STATE, snapshot: Option.some(v2ShellSnapshot) });
    const view = withOfflineHistory(runtime, () => shell, { stateAtom: () => live }).stateAtom(
      environmentId,
      v2ThreadId,
    );
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
    const cached = yield* AtomRegistry.toStream(registry, view).pipe(
      Stream.map((v) => AsyncResult.getOrElse(v, () => EMPTY_ENVIRONMENT_THREAD_STATE)),
      Stream.filter((v) => v.status === "cached"),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
    assert.equal(cached.sequence, 0);
    assert.equal(Option.getOrThrow(cached.data).messages[0]?.text, "last answer");
    assert.isTrue(Option.isNone(registry.get(live).value.data));
    registry.set(
      live,
      AsyncResult.success<EnvironmentThreadState>({
        ...EMPTY_ENVIRONMENT_THREAD_STATE,
        data: Option.some(v2Projection),
        status: "live",
        sequence: 42,
      }),
    );
    assert.strictEqual(registry.get(view), registry.get(live));
  }),
);
