import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

type Step = "drafts" | "history";

// A background wake can overlap an existing foreground sync. Wait on those same
// subscriptions, including the final disk writes, instead of opening a second replica.
export function createOfflineRefresh(options: {
  registry: AtomRegistry.AtomRegistry;
  ready: Atom.Atom<boolean>;
  removed: AbortSignal;
  request: () => readonly Step[];
}) {
  const waiters = new Set<(step: Step, ok: boolean) => void>();

  function refresh(cancel: AbortSignal) {
    return new Promise<boolean>((resolve) => {
      const remaining = new Set<Step>();
      let success = true;
      const abort = () => finish(false);
      const removed = () => finish(true);
      function finish(ok: boolean) {
        unsubscribe();
        waiters.delete(settle);
        cancel.removeEventListener("abort", abort);
        options.removed.removeEventListener("abort", removed);
        resolve(ok);
      }
      function settle(step: Step, ok: boolean) {
        if (!remaining.delete(step)) return;
        success &&= ok;
        if (remaining.size === 0) finish(success);
      }
      function start() {
        if (waiters.has(settle) || !options.registry.get(options.ready)) return;
        waiters.add(settle);
        for (const step of options.request()) remaining.add(step);
        if (!remaining.size) finish(true);
      }
      const unsubscribe = options.registry.subscribe(options.ready, start);
      cancel.addEventListener("abort", abort);
      options.removed.addEventListener("abort", removed);
      if (cancel.aborted) abort();
      else if (options.removed.aborted) removed();
      else start();
    });
  }

  return {
    refresh,
    settled(step: Step, ok: boolean) {
      for (const waiter of waiters) waiter(step, ok);
    },
  };
}
