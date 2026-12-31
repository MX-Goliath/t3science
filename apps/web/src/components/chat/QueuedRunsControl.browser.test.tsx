import { CommandId, EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  SKILL_REQUIRES_NEW_TURN_CODE,
  OrchestrationV2DispatchCommandError,
} from "@t3tools/contracts/orchestrationV2";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import {
  formatComposerContextReference,
  toComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import { useState } from "react";
import { userEvent } from "vite-plus/test/browser";
import { fakeTimers } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { ToastProvider } from "../ui/toast";
import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import { RunId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { createRef, Profiler, type ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  threadState: null as unknown as Atom.Writable<AsyncResult.AsyncResult<EnvironmentThreadState>>,
  workflow: null as unknown,
  command: vi.fn<() => Promise<unknown>>(),
}));

vi.mock(import("@t3tools/client-runtime/state/thread-workflows"), async (importOriginal) => ({
  ...(await importOriginal()),
  deriveThreadQueueWorkflowState: (() => state.workflow) as never,
}));

vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  // The linked environment is connected, but its thread is not in the loaded shell.
  useQuietThreadShellSelector: ((
    target: { readonly environmentId: string } | null,
    select: (shell: { readonly title: string } | null) => unknown,
  ) =>
    select(
      target === null || target.environmentId === "environment:linked"
        ? null
        : { title: "Release lead" },
    )) as never,
}));

vi.mock(import("../../state/environments"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentLabel: ((environmentId: string | null) =>
    environmentId === "environment:linked" ? "Linked" : null) as never,
}));

vi.mock(import("../../state/query"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentQuery: (() => ({
    data: { tasks: [{ id: "task:webhook", title: "PR dispatcher" }] },
  })) as never,
}));

// Model mention chips read the environment's provider models from its server config.
vi.mock(import("../../state/server"), async (importOriginal) => {
  const actual = await importOriginal();
  const { Atom } = await import("effect/reactivity");
  const config = Atom.make({
    environment: { platform: { os: "linux" }, capabilities: {} },
    availableEditors: [],
    settings: { providerInstances: {} },
    providers: [
      {
        instanceId: "codex",
        driver: "codex",
        displayName: "Codex",
        models: [{ slug: "gpt-6.1", name: "GPT-6.1", isCustom: false, capabilities: {} }],
      },
    ],
  });
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: (() => config) as never,
    },
  };
});

// The thread detail atoms are real, fed by one state atom the test writes.
vi.mock(import("../../state/threads"), async (importOriginal) => {
  const { createEnvironmentThreadDetailAtoms, EMPTY_ENVIRONMENT_THREAD_STATE } =
    await import("@t3tools/client-runtime/state/threads");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  const { makeThreadProjectionFixture } = await import("../../test-fixtures");
  state.threadState = Atom.make<AsyncResult.AsyncResult<EnvironmentThreadState>>(
    AsyncResult.success({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some(makeThreadProjectionFixture()),
    }),
  ).pipe(Atom.keepAlive);
  return {
    ...(await importOriginal()),
    environmentThreadDetails: createEnvironmentThreadDetailAtoms(() => state.threadState),
  };
});

vi.mock(import("../../state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: (() => state.command) as never,
}));

vi.mock(import("../../assets/assetUrls"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAssetUrls: ((_environmentId: never, resources: ReadonlyArray<{ attachmentId: string }>) =>
    resources.map((resource) => `https://assets.test/${resource.attachmentId}`)) as never,
}));

import "~/index.css";
import { EMPTY_ENVIRONMENT_THREAD_STATE } from "@t3tools/client-runtime/state/threads";

import { act, render as renderUi } from "../../../test/render";
import { makeStreamingTimelineFixture, makeThreadProjectionFixture } from "../../test-fixtures";
import { QueuedRunsControl, type QueuedRunsControlHandle } from "./QueuedRunsControl";
import { QueuedRunsControl as ScienceQueuedRunsControl } from "./ScienceQueuedRunsControl";
import { ExpandedImageDialog } from "./ExpandedImageDialog";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";

function setup() {
  state.workflow = null;
  state.command.mockReset().mockResolvedValue(AsyncResult.success(undefined));
}

const baseProps = {
  canOperateThread: true,
  environmentId: "environment:test" as never,
  optimisticMessages: [],
  threadId: "thread:test" as never,
  editingRunId: null,
  editBlockedReason: null,
  onEditQueuedRun: () => undefined,
  onCancelEdit: () => undefined,
  timestampFormat: "locale",
  onOpenThread: () => undefined,
  onImageExpand: () => undefined,
} satisfies ComponentProps<typeof QueuedRunsControl>;

async function renderQueue(props: Partial<ComponentProps<typeof QueuedRunsControl>> = {}) {
  return renderUi(<QueuedRunsControl {...baseProps} {...props} />);
}

it.each([false, true])(
  "opens queued images in the existing gallery, pending=%s",
  async (pending) => {
    setup();
    const attachments = ["first.png", "second.png"].map((name) => ({
      type: "image" as const,
      id: name,
      name,
      mimeType: "image/png",
      sizeBytes: 128,
    }));
    state.workflow = {
      activeRun: null,
      queuedRuns: pending
        ? []
        : [
            {
              run: { id: "run:queued", userMessageId: "message:queued" },
              text: "Later",
              attachments,
            },
          ],
    };
    function QueueWithGallery() {
      const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
      return (
        <>
          <QueuedRunsControl
            {...baseProps}
            optimisticMessages={
              pending
                ? [
                    {
                      id: MessageId.make("message:pending"),
                      inputIntent: "queued_turn",
                      text: "Later",
                      attachments: attachments.map((attachment) => ({
                        ...attachment,
                        previewUrl: `https://assets.test/${attachment.id}`,
                      })),
                    },
                  ]
                : []
            }
            onImageExpand={setPreview}
          />
          {preview ? (
            <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />
          ) : null}
        </>
      );
    }
    await using _screen = await renderUi(<QueueWithGallery />);

    await page.getByRole("button", { name: "Preview second.png", exact: true }).click();
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await expect.element(page.getByText("second.png (2/2)", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Previous media", exact: true }).click();
    await expect.element(page.getByText("first.png (1/2)", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Close image preview", exact: true }).click();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(page.getByText("Later", { exact: true })).toBeVisible();
  },
);

it.each([
  { mode: "standard", Queue: QueuedRunsControl },
  { mode: "Science", Queue: ScienceQueuedRunsControl },
])(
  "links queued assistant quotes to their source and preserves the citation when editing ($mode)",
  async ({ Queue }) => {
    setup();
    const quotedText = "Cache the parsed config per worktree.";
    const citation = {
      version: 1,
      environmentId: EnvironmentId.make("environment:linked"),
      threadId: ThreadId.make("thread:test"),
      messageId: MessageId.make("message:assistant"),
      text: quotedText,
      start: 0,
      end: quotedText.length,
      prefix: "",
      suffix: "",
    } as const;
    const quote = serializeAssistantCitation(citation);
    const comment = "What happens when a worktree is removed?";
    const commentedQuote = serializeAssistantCitation({ ...citation, comment });
    const quoteAndText = `About this decision:\n\n${commentedQuote}\n\nWhy per worktree?`;
    const inlineImage = formatComposerContextReference({
      kind: "image",
      contextId: toComposerContextId("header"),
      label: "header.png",
    });
    state.workflow = {
      activeRun: { id: "run:active" },
      canPromoteToSteer: true,
      canReorder: true,
      queuedRuns: [
        {
          run: { id: "run:quote-and-text", userMessageId: "message:quote-and-text" },
          text: quoteAndText,
          attachments: [],
        },
        {
          run: { id: "run:inline-image", userMessageId: "message:inline-image" },
          text: `Make the header look like ${inlineImage} and keep the logo.`,
          attachments: [{ type: "image", id: "attachment:header", name: "header.png" }],
        },
      ],
    };
    const onEditQueuedRun = vi.fn();
    await using _screen = await renderUi(
      <Queue
        {...baseProps}
        onEditQueuedRun={onEditQueuedRun}
        optimisticMessages={[
          { id: MessageId.make("message:pending"), inputIntent: "queued_turn", text: quote },
        ]}
      />,
    );

    const commentedChip = page.getByRole("link", { name: `View cited assistant text: ${comment}` });
    await expect.element(commentedChip).toBeVisible();
    expect(commentedChip.element().getAttribute("href")).toMatch(
      /^\/environment%3Alinked\/thread%3Atest#assistant-citation=/,
    );
    await expect
      .element(page.getByRole("link", { name: `View cited assistant text: ${quotedText}` }))
      .toBeVisible();
    await expect
      .element(
        page.getByText("Make the header look like header.png and keep the logo.", { exact: true }),
      )
      .toBeVisible();

    await page.getByRole("button", { name: "Edit queued message", exact: true }).nth(0).click();
    expect(onEditQueuedRun).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ text: quoteAndText }),
    );
  },
);

it("shows who sent a queued message and folds automation and agent prompts", async () => {
  setup();
  const message = (id: string, fields: Record<string, unknown>) => ({
    id,
    role: "user",
    createdAt: DateTime.makeUnsafe("2026-10-27T12:00:00.000Z"),
    ...fields,
  });
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    queuedRuns: [
      [
        "run:automation",
        "GitHub labeled a pull request.\nFollow the runbook.",
        {
          createdBy: "agent",
          scheduledTaskId: "task:webhook",
        },
      ],
      [
        "run:agent",
        "Review finished.",
        {
          createdBy: "agent",
          creationSource: "provider",
          senderThreadId: "thread:lead",
        },
      ],
      [
        "run:linked",
        "Linked review finished.",
        {
          createdBy: "agent",
          creationSource: "mcp",
          linkedSender: {
            environmentId: "environment:linked",
            threadId: "thread:linked-lead",
            title: "Title when sent",
          },
        },
      ],
      [
        "run:server",
        "Continue where you left off.",
        {
          createdBy: "agent",
          creationSource: "server",
        },
      ],
    ].map(([runId, text, fields]) => ({
      run: { id: runId, userMessageId: `${runId}:message` },
      text,
      attachments: [],
      message: message(`${runId}:message`, { text, ...(fields as object) }),
    })),
  };
  const onOpenThread = vi.fn();
  await using _screen = await renderQueue({ onOpenThread });

  const automation = page.getByRole("button", { name: /Automation/ });
  await expect.element(automation).toHaveAttribute("aria-expanded", "false");
  await expect.element(page.getByText(/Follow the runbook/)).not.toBeInTheDocument();
  await automation.click();
  await expect.element(page.getByText(/Follow the runbook/)).toBeVisible();
  await expect.element(page.getByRole("link", { name: "Open automation" })).toBeInTheDocument();

  await expect.element(page.getByRole("button", { name: /Release lead/ })).toBeVisible();
  await page.getByRole("button", { name: /Release lead/ }).click();
  expect(onOpenThread).toHaveBeenCalledExactlyOnceWith("thread:lead", "environment:test");
  await page.getByRole("button", { name: "Show all 4 queued" }).click();
  // A sender in a connected linked environment keeps the title it sent and opens there.
  await expect.element(page.getByRole("button", { name: /Title when sent/ })).toBeVisible();
  await page.getByRole("button", { name: /Title when sent/ }).click();
  expect(onOpenThread).toHaveBeenLastCalledWith("thread:linked-lead", "environment:linked");

  await expect.element(page.getByText("Sent by T3 Code")).toBeVisible();
  await expect.element(page.getByText("Continue where you left off.")).toBeVisible();
});

it("keeps keyboard focus when reordering in the scrollable queue", async () => {
  setup();
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    canReorder: true,
    queuedRuns: ["first", "second", "third", "fourth"].map((id) => ({
      run: { id: `run:${id}`, userMessageId: `message:${id}` },
      text: id,
      attachments: [],
    })),
  };
  await using screen = await renderUi(<ScienceQueuedRunsControl {...baseProps} />);
  const grip = screen.getByRole("button", { name: /Reorder queued message 2 of 4/ });
  await userEvent.click(grip);
  await userEvent.keyboard("{ArrowDown}");
  expect(state.command).toHaveBeenCalledTimes(1);

  await expect.element(screen.getByText("third", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("fourth", { exact: true })).toBeVisible();
  await expect.element(grip).toHaveFocus();
  await screen.getByRole("button", { name: "Collapse queued messages" }).click();
  await expect.element(screen.getByText("third", { exact: true })).not.toBeVisible();
  await screen.getByRole("button", { name: "Expand queued messages" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Send now", exact: true }).nth(3))
    .toBeVisible();
  await screen.rerender(<ScienceQueuedRunsControl {...baseProps} canOperateThread={false} />);
  await expect.element(grip).not.toBeInTheDocument();
});

it("does not re-render while assistant text streams into the thread", async () => {
  setup();
  state.workflow = {
    activeRun: { id: "run:active" },
    canPromoteToSteer: true,
    queuedRuns: [
      {
        run: { id: "run:queued", userMessageId: "message:queued" },
        text: "Run the tests next",
        attachments: [],
      },
    ],
  };
  const base = makeThreadProjectionFixture();
  // Each delta replaces only the streaming reply; every other item keeps its identity.
  const timeline = makeStreamingTimelineFixture().visibleTurnItems;
  const thread = (text: string, done = false) => {
    const items = timeline.map((entry) =>
      entry.item.type === "assistant_message" && entry.item.streaming
        ? {
            ...entry,
            item: done
              ? { ...entry.item, text, streaming: false, status: "completed" as const }
              : { ...entry.item, text },
          }
        : entry,
    );
    return AsyncResult.success<EnvironmentThreadState>({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some({
        ...base,
        turnItems: items.map(({ item }) => item),
        visibleTurnItems: items,
      }),
    });
  };
  const registry = AtomRegistry.make();
  await using stack = new AsyncDisposableStack();
  stack.defer(() => registry.dispose());
  registry.set(state.threadState, thread("Hel"));
  let renders = 0;
  await using _screen = await renderUi(
    <RegistryContext.Provider value={registry}>
      <Profiler id="queue" onRender={() => (renders += 1)}>
        <QueuedRunsControl {...baseProps} />
      </Profiler>
    </RegistryContext.Provider>,
  );
  await expect.element(page.getByText("Run the tests next", { exact: true })).toBeVisible();
  const settled = renders;

  await act(() => registry.set(state.threadState, thread("Hello")));
  await act(() => registry.set(state.threadState, thread("Hello there")));
  expect(renders).toBe(settled);

  await act(() => registry.set(state.threadState, thread("Hello there", true)));
  expect(renders).toBeGreaterThan(settled);
});

it.each([QueuedRunsControl, ScienceQueuedRunsControl])(
  "tells the user why Send now was rejected (%#)",
  async (Queue) => {
    setup();
    const reason = "Target run run:active is stopping and cannot be steered.";
    state.workflow = {
      activeRun: { id: "run:active" },
      canPromoteToSteer: true,
      queuedRuns: [
        {
          run: { id: "run:queued", userMessageId: "message:queued" },
          text: "Follow up",
          attachments: [],
        },
      ],
    };
    state.command.mockResolvedValue(
      AsyncResult.failure(
        Cause.fail(
          new OrchestrationV2DispatchCommandError({
            commandId: CommandId.make("command:promote"),
            commandType: "queued-message.promote-to-steer",
            message: reason,
            detail: reason,
          }),
        ),
      ),
    );
    await using _screen = await renderUi(
      <ToastProvider timeout={0}>
        <Queue {...baseProps} />
      </ToastProvider>,
    );

    await page.getByRole("button", { name: "Send now" }).click();
    await vi.waitFor(() => expect(page.getByText(reason).element()).toBeVisible());
  },
);

it.each([
  { mode: "standard", Queue: QueuedRunsControl },
  { mode: "Science", Queue: ScienceQueuedRunsControl },
])(
  "keeps the send shortcut from the composer while Stop blocks the queued message ($mode)",
  async ({ Queue }) => {
    setup();
    state.workflow = {
      activeRun: { id: "run:active" },
      canPromoteToSteer: true,
      queuedRuns: [
        {
          run: { id: "run:queued", userMessageId: "message:queued" },
          text: "Follow up",
          attachments: [],
          stopBlocksPromotion: true,
        },
      ],
    };
    const ref = createRef<QueuedRunsControlHandle>();
    await using _screen = await renderUi(<Queue {...baseProps} ref={ref} />);

    await expect.element(page.getByText("Follow up", { exact: true })).toBeVisible();
    expect(ref.current?.steerNext(false)).toBe(true);
    expect(state.command).toHaveBeenCalledTimes(0);
  },
);

it.each([
  { mode: "standard", Queue: QueuedRunsControl },
  { mode: "Science", Queue: ScienceQueuedRunsControl },
])(
  "shares the hover tooltip between Remove and Edit and keeps it when Edit is disabled ($mode)",
  async ({ Queue }) => {
    setup();
    const reason = "Answer the question to edit queued messages";
    state.workflow = {
      activeRun: { id: "run:active" },
      canPromoteToSteer: true,
      queuedRuns: [
        {
          run: { id: "run:queued", userMessageId: "message:queued" },
          text: "Follow up",
          attachments: [],
        },
      ],
    };
    await using screen = await renderUi(
      <SharedTooltipProvider>
        <Queue {...baseProps} editBlockedReason={reason} />
      </SharedTooltipProvider>,
    );
    using _timers = fakeTimers();

    const editButton = screen.getByRole("button", { name: "Edit queued message", exact: true });
    const removeButton = screen.getByRole("button", { name: "Remove queued message", exact: true });
    expect(editButton.element()).toBeDisabled();

    await userEvent.hover(editButton.element().parentElement!);
    await act(() => vi.advanceTimersByTime(600));
    expect(page.getByText(reason).element()).toBeVisible();

    await userEvent.hover(removeButton);
    await act(() => vi.advanceTimersByTime(600));
    expect(page.getByText("Remove from queue").element()).toBeVisible();
    expect(page.getByText(reason).query()).toBeNull();

    await screen.rerender(
      <SharedTooltipProvider>
        <Queue {...baseProps} />
      </SharedTooltipProvider>,
    );
    await userEvent.hover(editButton);
    await act(() => vi.advanceTimersByTime(600));
    expect(page.getByText("Edit in the composer").element()).toBeVisible();
    expect(page.getByText("Remove from queue").query()).toBeNull();
  },
);

it.each([QueuedRunsControl, ScienceQueuedRunsControl])(
  "keeps the send shortcut without sending while editing the first queued message (%#)",
  async (Queue) => {
    setup();
    const firstRunId = RunId.make("run:first");
    const secondRunId = RunId.make("run:second");
    state.workflow = {
      activeRun: { id: "run:active" },
      canPromoteToSteer: true,
      queuedRuns: [
        {
          run: { id: firstRunId, userMessageId: "message:first" },
          text: "First follow up",
          attachments: [],
          stopBlocksPromotion: false,
        },
        {
          run: { id: secondRunId, userMessageId: "message:second" },
          text: "Second follow up",
          attachments: [],
          stopBlocksPromotion: false,
        },
      ],
    };
    const ref = createRef<QueuedRunsControlHandle>();
    await using screen = await renderUi(
      <Queue {...baseProps} ref={ref} editingRunId={firstRunId} />,
    );

    await expect.element(page.getByText("First follow up", { exact: true })).toBeVisible();
    expect(ref.current?.steerNext(false)).toBe(true);
    expect(state.command).toHaveBeenCalledTimes(0);

    await screen.rerender(
      <Queue {...baseProps} ref={ref} editingRunId={firstRunId} isSavingEdit />,
    );
    await expect
      .element(screen.getByRole("button", { name: "Cancel editing queued message" }))
      .toBeDisabled();
    await expect
      .element(screen.getByRole("button", { name: "Edit queued message" }))
      .toBeDisabled();

    await screen.rerender(<Queue {...baseProps} ref={ref} editingRunId={secondRunId} />);
    await act(async () => {
      expect(ref.current?.steerNext(false)).toBe(true);
    });
    expect(state.command).toHaveBeenCalledTimes(1);
    if (Queue === QueuedRunsControl) {
      const moveDown = page.getByRole("button", { name: "Move down" });
      await expect.element(moveDown).toBeEnabled();
      await screen.rerender(<Queue {...baseProps} canOperateThread={false} />);
      await expect.element(moveDown).not.toBeInTheDocument();
    }
  },
);

it.each([QueuedRunsControl, ScienceQueuedRunsControl])(
  "shows a queued code fragment with its first line's indentation (%#)",
  async (Queue) => {
    setup();
    const fragment = "  retries: 3\n  timeout: 30";
    state.workflow = {
      activeRun: { id: "run:active" },
      canPromoteToSteer: false,
      queuedRuns: [
        {
          run: { id: RunId.make("run:indented"), userMessageId: "message:indented" },
          text: fragment,
          attachments: [],
          stopBlocksPromotion: false,
        },
      ],
    };
    await using _screen = await renderUi(<Queue {...baseProps} />);

    const bubble = page.getByText("retries: 3", { exact: false });
    await expect.element(bubble).toBeVisible();
    expect(bubble.element().textContent).toBe(fragment);
  },
);

it.each([QueuedRunsControl, ScienceQueuedRunsControl])(
  "shows model mentions in a queued message as chips (%#)",
  async (Queue) => {
    setup();
    state.workflow = {
      activeRun: { id: "run:active" },
      canPromoteToSteer: false,
      queuedRuns: [
        {
          run: { id: RunId.make("run:mention"), userMessageId: "message:mention" },
          text: "Compare with model:codex/gpt-6.1 next",
          attachments: [],
          stopBlocksPromotion: false,
        },
      ],
    };
    await using _screen = await renderUi(<Queue {...baseProps} />);

    await expect
      .element(page.getByRole("button", { name: "Model GPT-6.1. Show details" }))
      .toBeVisible();
    await expect
      .element(page.getByText("model:codex/gpt-6.1", { exact: false }))
      .not.toBeInTheDocument();
  },
);

it.each([QueuedRunsControl, ScienceQueuedRunsControl])(
  "keeps a blocked skill confirmation available and blocks edits during the send (%#)",
  async (Queue) => {
    setup();
    state.workflow = {
      activeRun: { id: "run:active", activeAttemptId: "attempt:active" },
      canPromoteToSteer: true,
      queuedRuns: [
        {
          run: { id: "run:queued", userMessageId: "message:queued" },
          text: "$review",
          attachments: [],
        },
        {
          run: { id: "run:later", userMessageId: "message:later" },
          text: "Later",
          attachments: [],
        },
      ],
    };
    const removal = Promise.withResolvers<unknown>();
    const retry = Promise.withResolvers<unknown>();
    state.command
      .mockResolvedValueOnce(
        AsyncResult.failure(
          Cause.fail(
            new OrchestrationV2DispatchCommandError({
              commandId: CommandId.make("cmd:steer"),
              commandType: "queued-message.promote-to-steer",
              message: "Skill requires a new turn",
              code: SKILL_REQUIRES_NEW_TURN_CODE,
            }),
          ),
        ),
      )
      .mockReturnValueOnce(removal.promise)
      .mockReturnValueOnce(retry.promise);
    const ref = createRef<QueuedRunsControlHandle>();
    await using _screen = await renderUi(
      <ToastProvider position="bottom-left">
        <Queue {...baseProps} ref={ref} />
      </ToastProvider>,
    );
    await act(async () => {
      ref.current?.steerNext(false);
    });
    const confirm = page.getByRole("button", { name: "Stop turn and send" });
    await page.getByRole("button", { name: "Remove queued message" }).nth(1).click();
    await confirm.click();
    expect(state.command).toHaveBeenCalledTimes(2);
    await act(async () => {
      removal.resolve(AsyncResult.success(undefined));
    });
    const edit = page.getByRole("button", { name: "Edit queued message" }).first();
    await expect.element(edit).toBeEnabled();
    await confirm.click();
    expect(state.command).toHaveBeenCalledTimes(3);
    expect(ref.current?.editLatest(false)).toBe(false);
    await expect.element(edit).toBeDisabled();
    await act(async () => {
      retry.resolve(AsyncResult.success(undefined));
    });
    await expect.element(edit).toBeEnabled();
  },
);
