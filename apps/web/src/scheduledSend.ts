import type { EnvironmentId, ThreadId, RunId } from "@t3tools/contracts/baseSchemas";
import type { ServerProviderUsageLimits } from "@t3tools/contracts/providerUsageLimits";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

export type ScheduledSendSource = "custom" | "rate-limit" | "agent-completion";
export type ScheduledSendLimitWindow = "fiveHour" | "weekly";

export interface ScheduledSendAgentTarget {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  turnId: RunId;
  threadTitle: string;
}

export interface ScheduledSendState {
  scheduledAt: string;
  source: ScheduledSendSource;
  limitWindow?: ScheduledSendLimitWindow;
  waitingForAgent?: ScheduledSendAgentTarget;
}

export interface RateLimitSchedule {
  scheduledSend: ScheduledSendState;
  remainingPercent: number;
  limitWindow: ScheduledSendLimitWindow;
}

const LOW_LIMIT_THRESHOLD_PERCENT = 20;

export function resolveRateLimitSchedule(
  usageLimits: ServerProviderUsageLimits | null | undefined,
  nowMs = Date.now(),
): RateLimitSchedule | null {
  const window =
    usageLimits?.windows.find((candidate) => candidate.kind === "session") ??
    usageLimits?.windows.find((candidate) => candidate.kind === "weekly");
  if (!window || 100 - window.usedPercent >= LOW_LIMIT_THRESHOLD_PERCENT || !window.resetsAt) {
    return null;
  }
  const limitWindow: ScheduledSendLimitWindow = window.kind === "session" ? "fiveHour" : "weekly";
  const scheduledAtMs = Date.parse(window.resetsAt);
  if (!Number.isFinite(scheduledAtMs) || scheduledAtMs <= nowMs) return null;

  return {
    scheduledSend: {
      scheduledAt: new Date(scheduledAtMs).toISOString(),
      source: "rate-limit",
      limitWindow,
    },
    remainingPercent: 100 - window.usedPercent,
    limitWindow,
  };
}

function scheduledSendTimeMs(scheduledSend: ScheduledSendState): number | null {
  const value = Date.parse(scheduledSend.scheduledAt);
  return Number.isFinite(value) ? value : null;
}

export function shouldPlaceScheduledSendInSidebarSection(
  scheduledSend: ScheduledSendState | null | undefined,
): boolean {
  return scheduledSend?.source !== undefined && scheduledSend.source !== "agent-completion";
}

export function isScheduledSendOverdue(
  scheduledSend: ScheduledSendState | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!scheduledSend) return false;
  if (scheduledSend.source === "agent-completion") return false;
  const scheduledAtMs = scheduledSendTimeMs(scheduledSend);
  return scheduledAtMs === null || scheduledAtMs <= nowMs;
}

export function shouldDispatchAgentCompletionSend(input: {
  scheduledSend: ScheduledSendState | null;
  dueScheduledSend: ScheduledSendState | null;
  phase: string;
  isSendBusy: boolean;
  isConnecting: boolean;
  isSendDisabled: boolean;
  noProviderAvailable: boolean;
}): boolean {
  return (
    input.scheduledSend !== null &&
    input.scheduledSend === input.dueScheduledSend &&
    input.scheduledSend.source === "agent-completion" &&
    input.phase !== "running" &&
    !input.isSendBusy &&
    !input.isConnecting &&
    !input.isSendDisabled &&
    !input.noProviderAvailable
  );
}

export function resolveAgentCompletionScheduleTarget(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id" | "title" | "runtime">,
): ScheduledSendAgentTarget | null {
  const activeRunId =
    thread.runtime &&
    ["preparing", "starting", "running", "waiting"].includes(thread.runtime.status)
      ? thread.runtime.activeRunId
      : null;
  if (activeRunId === null) return null;

  return {
    environmentId: thread.environmentId,
    threadId: thread.id,
    turnId: activeRunId,
    threadTitle: thread.title,
  };
}

export function resolveRunningAgentScheduleTargets(
  shells: ReadonlyArray<EnvironmentThreadShell>,
  currentThread: { environmentId: EnvironmentId; threadId: ThreadId },
): ScheduledSendAgentTarget[] {
  return shells.flatMap((shell) => {
    const target = resolveAgentCompletionScheduleTarget(shell);
    if (
      target === null ||
      (shell.environmentId === currentThread.environmentId && shell.id === currentThread.threadId)
    ) {
      return [];
    }
    return [target];
  });
}

interface ArmedScheduledSend {
  scheduledAtMs: number;
  timeoutId: ReturnType<typeof setTimeout>;
}

interface ArmedAgentCompletionSend {
  unsubscribe: (() => void) | null;
}

const armedScheduledSends = new Map<string, ArmedScheduledSend>();
const armedAgentCompletionSends = new Map<string, ArmedAgentCompletionSend>();
const MAX_TIMEOUT_MS = 2_147_483_647;

export function cancelArmedScheduledSend(key: string): void {
  const armed = armedScheduledSends.get(key);
  if (armed) {
    globalThis.clearTimeout(armed.timeoutId);
    armedScheduledSends.delete(key);
  }
  const agentCompletion = armedAgentCompletionSends.get(key);
  agentCompletion?.unsubscribe?.();
  armedAgentCompletionSends.delete(key);
}

export function armAgentCompletionSend(input: {
  key: string;
  getWaitingState: () => "running" | "complete" | "unknown";
  subscribe: (onChange: () => void) => () => void;
  onDue: () => void | Promise<void>;
}): boolean {
  cancelArmedScheduledSend(input.key);
  const armed: ArmedAgentCompletionSend = { unsubscribe: null };
  armedAgentCompletionSends.set(input.key, armed);

  const check = () => {
    if (armedAgentCompletionSends.get(input.key) !== armed) return;
    if (input.getWaitingState() !== "complete") return;
    armed.unsubscribe?.();
    armedAgentCompletionSends.delete(input.key);
    void input.onDue();
  };

  const unsubscribe = input.subscribe(check);
  armed.unsubscribe = unsubscribe;
  if (!armedAgentCompletionSends.has(input.key)) {
    unsubscribe();
    return true;
  }
  check();
  return true;
}

export function armScheduledSend(input: {
  key: string;
  scheduledSend: ScheduledSendState;
  onDue: () => void | Promise<void>;
}): boolean {
  const scheduledAtMs = scheduledSendTimeMs(input.scheduledSend);
  if (scheduledAtMs === null || scheduledAtMs <= Date.now()) return false;

  cancelArmedScheduledSend(input.key);
  const armNextBoundary = () => {
    const remainingMs = scheduledAtMs - Date.now();
    const timeoutId = globalThis.setTimeout(
      () => {
        if (Date.now() < scheduledAtMs) {
          armNextBoundary();
          return;
        }
        armedScheduledSends.delete(input.key);
        void input.onDue();
      },
      Math.min(remainingMs, MAX_TIMEOUT_MS),
    );
    armedScheduledSends.set(input.key, { scheduledAtMs, timeoutId });
  };
  armNextBoundary();
  return true;
}

export function isScheduledSendArmed(key: string, scheduledAt: string): boolean {
  const scheduledAtMs = Date.parse(scheduledAt);
  return armedScheduledSends.get(key)?.scheduledAtMs === scheduledAtMs;
}

export function resetScheduledSendRuntimeForTests(): void {
  for (const armed of armedScheduledSends.values()) {
    globalThis.clearTimeout(armed.timeoutId);
  }
  armedScheduledSends.clear();
  for (const armed of armedAgentCompletionSends.values()) {
    armed.unsubscribe?.();
  }
  armedAgentCompletionSends.clear();
}
