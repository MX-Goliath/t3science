import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { OfflineHistory } from "@t3tools/contracts/offlineWorkspace";
import {
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { parseScopedThreadKey, scopedThreadKey } from "../environment/scoped.ts";
import { persistQuery } from "./queryPersistence.ts";
import { createEnvironmentRpcCommand, createRuntimeCommand } from "./runtime.ts";
import type { EnvironmentShellState } from "./shell.ts";
import { EMPTY_ENVIRONMENT_THREAD_STATE, type EnvironmentThreadState } from "./threadState.ts";

const manifestKey = "offline-history:index";
const pageKey = (slot: number) => `offline-history:page:${slot}`;
const manifest = persistQuery(
  Schema.Array(
    Schema.Struct({
      threadId: ThreadId,
      slot: Schema.Int,
      stamp: Schema.String,
    }),
  ),
);
const page = persistQuery(Schema.NullOr(OfflineHistory));

export function offlineThreads(threads: readonly OrchestrationV2ThreadShell[]) {
  const counts = new Map<string, number>();
  return threads
    .filter(
      (t) =>
        t.archivedAt === null &&
        t.deletedAt === null &&
        !t.lineage.sideChat &&
        t.lineage.relationshipToParent !== "subagent" &&
        !t.lineage.workflowStep &&
        t.handoff?.state !== "departed",
    )
    .sort(
      (a, b) =>
        DateTime.toEpochMillis(b.latestVisibleMessage?.updatedAt ?? b.updatedAt) -
        DateTime.toEpochMillis(a.latestVisibleMessage?.updatedAt ?? a.updatedAt),
    )
    .filter((t) => {
      if (t.pinnedAt) return true;
      const count = counts.get(t.projectId) ?? 0;
      counts.set(t.projectId, count + 1);
      return count < 20;
    })
    .map((t) => ({
      threadId: t.id,
      stamp: JSON.stringify(
        t.activeRunId
          ? [t.activeRunId, t.latestUserMessageAt?.epochMilliseconds]
          : [
              t.latestVisibleMessage?.id,
              t.latestVisibleMessage?.updatedAt?.epochMilliseconds,
              t.latestRunId,
              t.latestRunCompletedAt?.epochMilliseconds,
              t.visibleItemCount,
            ],
      ),
    }));
}

type HistoryRequest = {
  environmentId: EnvironmentId;
  threads: readonly OrchestrationV2ThreadShell[];
  active: () => boolean;
};

export function createHistoryRefresh<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  const history = createEnvironmentRpcCommand(runtime, {
    tag: WS_METHODS.offlineHistory,
    label: "offline:history",
  });
  const refresh = createRuntimeCommand(runtime, {
    label: "offline:refresh",
    execute: Effect.fn("OfflineWorkspace.refresh")(function* (
      { environmentId, threads, active }: HistoryRequest,
      registry: AtomRegistry.AtomRegistry,
    ) {
      const previous = Option.getOrElse(yield* manifest.load(environmentId, manifestKey), () => []);
      const targets = offlineThreads(threads);
      const wanted = new Set(targets.map((t) => t.threadId));
      const retained = new Map(
        previous.filter((row) => wanted.has(row.threadId)).map((row) => [row.threadId, row]),
      );
      const used = new Set([...retained.values()].map((row) => row.slot));
      let nextSlot = 0;
      for (const row of previous) {
        if (!active()) return;
        if (!wanted.has(row.threadId)) yield* page.save(environmentId, pageKey(row.slot), null);
      }
      const changes = targets.filter((t) => retained.get(t.threadId)?.stamp !== t.stamp);
      if (!changes.length && retained.size !== previous.length)
        yield* manifest.save(environmentId, manifestKey, [...retained.values()]);
      for (let i = 0; i < changes.length && active(); i += 6) {
        const batch = changes.slice(i, i + 6);
        const data = yield* history.run(registry, {
          environmentId,
          input: { threadIds: batch.map((t) => t.threadId) },
        });
        for (const result of data) {
          if (!active()) return;
          const target = batch.find((t) => t.threadId === result.threadId);
          if (!target) continue;
          while (used.has(nextSlot)) nextSlot++;
          const slot = retained.get(target.threadId)?.slot ?? nextSlot;
          used.add(slot);
          yield* page.save(environmentId, pageKey(slot), result);
          retained.set(target.threadId, { ...target, slot });
        }
        yield* manifest.save(environmentId, manifestKey, [...retained.values()]);
      }
    }),
    concurrency: { mode: "serial", key: ({ environmentId }: HistoryRequest) => environmentId },
  });
  return { refresh, permissionAtom: history.permissionAtom };
}

function offlineProjection(
  thread: OrchestrationV2ThreadShell,
  history: OfflineHistory,
): OrchestrationV2ThreadProjection {
  const turnItems = history.messages.map((message): OrchestrationV2TurnItem => {
    const base = {
      ...message,
      threadId: thread.id,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      status: "completed" as const,
      title: null,
      startedAt: message.updatedAt,
      completedAt: message.updatedAt,
    };
    return message.type === "user_message"
      ? {
          ...base,
          type: "user_message",
          createdBy: "user",
          creationSource: "web",
          inputIntent: "turn_start",
          attachments: [],
        }
      : { ...base, type: "assistant_message", streaming: false };
  });
  return {
    thread: { ...thread, lastVisitedAt: thread.lastVisitedAt ?? null },
    updatedAt: thread.updatedAt,
    turnItems,
    visibleTurnItems: turnItems.map((item, position) => ({
      position,
      item,
      visibility: "local",
      sourceThreadId: thread.id,
      sourceItemId: item.id,
    })),
    messages: history.messages.map((item) => ({
      id: item.messageId,
      threadId: thread.id,
      runId: item.runId,
      nodeId: null,
      role: item.type === "user_message" ? "user" : "assistant",
      text: item.text,
      streaming: false,
      attachments: [],
      createdBy: item.type === "user_message" ? "user" : "agent",
      creationSource: item.type === "user_message" ? "web" : "provider",
      createdAt: item.updatedAt,
      updatedAt: item.updatedAt,
    })),
    runs: [],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    plans: [],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
  };
}

// A text preview has no replay cursor. Keep it outside the live subscription and its resume cache.
export function withOfflineHistory<R, E, Failure>(
  runtime: Atom.AtomRuntime<R, E>,
  shellAtom: (id: EnvironmentId) => Atom.Atom<EnvironmentShellState>,
  source: {
    stateAtom: (
      environmentId: EnvironmentId,
      threadId: ThreadId,
    ) => Atom.Atom<AsyncResult.AsyncResult<EnvironmentThreadState, Failure>>;
  },
) {
  const family = Atom.family((key: string) => {
    const { environmentId, threadId } = parseScopedThreadKey(key)!;
    const saved = runtime
      .atom(
        Effect.gen(function* () {
          const index = yield* manifest.load(environmentId, manifestKey);
          const entry = Option.getOrNull(index)?.find((row) => row.threadId === threadId);
          if (!entry) return null;
          const value = Option.getOrNull(yield* page.load(environmentId, pageKey(entry.slot)));
          return value?.threadId === threadId ? value : null;
        }),
      )
      .pipe(Atom.setIdleTTL(0));
    const thread = Atom.make((get) =>
      Option.getOrNull(get(shellAtom(environmentId)).snapshot)?.threads.find(
        (t) => t.id === threadId,
      ),
    );
    return Atom.make((get): AsyncResult.AsyncResult<EnvironmentThreadState, Failure> => {
      const result = get(source.stateAtom(environmentId, threadId));
      const state = AsyncResult.getOrElse(result, () => EMPTY_ENVIRONMENT_THREAD_STATE);
      if (state.status === "live" || state.status === "deleted") return result;
      const row = get(thread);
      if (!row) return result;
      const history = AsyncResult.getOrElse(get(saved), () => null);
      const latest = history?.messages.at(-1);
      if (
        !history ||
        !latest ||
        (Option.isSome(state.data) &&
          !DateTime.isGreaterThan(latest.updatedAt, state.data.value.updatedAt))
      )
        return result;
      return AsyncResult.success({
        ...EMPTY_ENVIRONMENT_THREAD_STATE,
        status: "cached",
        data: Option.some(offlineProjection(row, history)),
      });
    }).pipe(Atom.setIdleTTL(0));
  });
  return {
    stateAtom: (environmentId: EnvironmentId, threadId: ThreadId) =>
      family(scopedThreadKey({ environmentId, threadId })),
  };
}

export function offlineMessageLabel(
  offline: string,
  messages: OrchestrationV2ThreadProjection["messages"] | undefined,
) {
  const last = messages?.at(-1);
  if (!last) return null;
  const time = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(last.updatedAt.epochMilliseconds);
  return `${offline} · ${time}`;
}
