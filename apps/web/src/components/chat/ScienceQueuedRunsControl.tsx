import { m as translateScienceCopy } from "~/i18n/messages";
import { T, useGT } from "gt-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { errorDisplayMessage, thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { msg } from "gt-react";
import { m } from "../../i18n/messages";
import { toastManager } from "../ui/toast";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { deriveThreadQueueWorkflowState } from "@t3tools/client-runtime/state/thread-workflows";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import type {
  ChatAttachment as ContractChatAttachment,
  EnvironmentId,
  KeybindingShortcut,
  MessageId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { isSlashCommand } from "@t3tools/shared/composerTrigger";
import { parseGoalCommand } from "@t3tools/contracts";
import { trimMessageText } from "@t3tools/shared/model";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import { Link } from "@tanstack/react-router";
import {
  ArrowUpIcon,
  GripVerticalIcon,
  CalendarClockIcon,
  ListOrderedIcon,
  Clock3Icon,
  MessagesSquareIcon,
  PencilIcon,
  XIcon,
} from "lucide-react";
import * as DateTime from "effect/DateTime";
import { useId, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";

import { useAssetUrls } from "../../assets/assetUrls";
import { threadEnvironment } from "../../state/threads";
import { useQuietThreadProjection, useQuietThreadShellSelector } from "../../state/entities";
import { useEnvironmentLabel } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { isImageAttachment, type ChatImageAttachment, type ChatMessage } from "../../types";
import { cn } from "~/lib/utils";
import { formatShortcutKeyParts, formatShortcutLabel } from "../../keybindings";
import { Button, InlineButton } from "../ui/button";
import { Kbd, KbdGroup } from "../ui/kbd";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { QueuedMessageText } from "./QueuedMessageText";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { ComposerBanner } from "./ComposerBanner";
import { GuestMessageName } from "./guestMessageStyle";
import { TimelineRowTimestamp } from "./TimelineRowParts";
import { FoldedMessageHeader, useScheduledTaskTitle } from "./TimelineUserMessageRow";
import { buildExpandedImagePreview, type ExpandedImagePreview } from "./ExpandedImagePreview";

export interface EditQueuedRunRequest {
  readonly runId: RunId;
  readonly messageId: MessageId;
  readonly text: string;
  readonly attachments: ReadonlyArray<ContractChatAttachment>;
}

const QUEUED_RUN_DRAG_TYPE = "application/x-t3code-queued-run";

export interface QueuedRunsControlHandle {
  steerNext: (repeat: boolean) => boolean;
  editLatest: (repeat: boolean) => boolean;
}

type ThreadQueueProjection = Parameters<typeof deriveThreadQueueWorkflowState>[0];

function queuedImageResources(projection: ThreadQueueProjection | undefined) {
  if (!projection) return [];
  return deriveThreadQueueWorkflowState(projection).queuedRuns.flatMap(({ attachments }) =>
    attachments.flatMap((attachment) =>
      isImageAttachment(attachment)
        ? [{ _tag: "attachment" as const, attachmentId: attachment.id }]
        : [],
    ),
  );
}

export function QueuedRunsControl({
  ref,
  ...props
}: {
  readonly ref?: Ref<QueuedRunsControlHandle>;
  readonly canOperateThread: boolean;
  readonly steerShortcut?: KeybindingShortcut | null;
  readonly editShortcutLabel?: string | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly optimisticMessages: ReadonlyArray<
    Pick<ChatMessage, "id" | "inputIntent" | "text" | "attachments">
  >;
  readonly editingRunId: RunId | null;
  readonly isSavingEdit?: boolean;
  readonly workspaceMissing?: boolean;
  /** Set while something else holds the composer, such as an open question. */
  readonly editBlockedReason: string | null;
  readonly onEditQueuedRun: (request: EditQueuedRunRequest) => void;
  readonly onCancelEdit: () => void;
  readonly timestampFormat: TimestampFormat;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
  readonly onImageExpand: (preview: ExpandedImagePreview) => void;
}) {
  const gt = useGT();
  const steerLabel = props.steerShortcut ? formatShortcutLabel(props.steerShortcut) : null;
  const steerKeyParts = props.steerShortcut ? formatShortcutKeyParts(props.steerShortcut) : null;
  const projection = useQuietThreadProjection(
    scopeThreadRef(props.environmentId, props.threadId),
  )?.projection;
  const reorder = useAtomCommand(threadEnvironment.reorderQueuedRun);
  const promote = useAtomCommand(threadEnvironment.promoteQueuedRun);
  const resume = useAtomCommand(threadEnvironment.resumeThreadQueue);
  const cancel = useAtomCommand(threadEnvironment.cancelQueuedRun);
  const [expanded, setExpanded] = useState(true);
  const queueListId = useId();
  const [busyRunId, setBusyRunId] = useState<RunId | null>(null);
  const [dragState, setDragState] = useState<{
    readonly runId: RunId;
    readonly insertIndex: number | null;
  } | null>(null);
  // Arm from the grip to prevent accidental text drags from reordering queued runs.
  const dragArmedRunIdRef = useRef<RunId | null>(null);
  const steerInFlightRef = useRef(false);
  // Run-only acknowledgements can resurrect pending rows after cancellation or startup.
  const acknowledgedMessageIds = new Set((projection?.messages ?? []).map((message) => message.id));
  const queuedImageAttachmentResources = queuedImageResources(projection);
  const queuedImageAttachmentUrls = useAssetUrls(
    props.environmentId,
    queuedImageAttachmentResources,
  );
  const workflow = projection ? deriveThreadQueueWorkflowState(projection) : null;
  const queued = workflow?.queuedRuns ?? [];
  const activeRun = workflow?.activeRun ?? null;
  const canReorder = props.canOperateThread && workflow?.canReorder === true;
  const canSendRun = (startsOwnTurn: boolean, stopBlocksPromotion = false) =>
    !props.workspaceMissing &&
    (workflow?.canSendNow === true ||
      (workflow?.canPromoteToSteer === true &&
        !stopBlocksPromotion &&
        (!startsOwnTurn || workflow.promoteSkipsCompaction === true)));

  const queuedImageUrlById = new Map(
    queuedImageAttachmentUrls.flatMap((url, index) => {
      const resource = queuedImageAttachmentResources[index];
      return url && resource ? [[resource.attachmentId, url] as const] : [];
    }),
  );
  const optimisticQueued = props.optimisticMessages.filter(
    (message) => message.inputIntent === "queued_turn" && !acknowledgedMessageIds.has(message.id),
  );
  const items = [
    ...queued.map(
      (
        { run, text, attachments, context, message, startsOwnTurn, stopBlocksPromotion },
        serverIndex,
      ) => ({
        key: run.id,
        message,
        runId: run.id,
        messageId: run.userMessageId,
        startsOwnTurn,
        stopBlocksPromotion,
        serverIndex,
        text,
        // A guest's message keeps the guest's words; the owner can cancel it, not rewrite it.
        editable: context?.guest === undefined,
        attachments,
        thumbnails: attachments.filter(isImageAttachment).map<ChatImageAttachment>((attachment) => {
          const previewUrl = queuedImageUrlById.get(attachment.id);
          return {
            ...attachment,
            type: "image",
            ...(previewUrl ? { previewUrl } : {}),
          };
        }),
        pending: false,
      }),
    ),
    ...optimisticQueued.map((message) => ({
      key: message.id,
      message: undefined,
      runId: null,
      messageId: null,
      startsOwnTurn: false,
      stopBlocksPromotion: false,
      serverIndex: null,
      text: message.text,
      editable: true,
      attachments: [] as ReadonlyArray<ContractChatAttachment>,
      thumbnails: (message.attachments ?? []).filter(isImageAttachment),
      pending: true,
    })),
  ];

  const move = async (runId: RunId, beforeRunId: RunId | null) => {
    if (!canReorder || busyRunId !== null) return;
    setBusyRunId(runId);
    const result = await reorder({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, runId, beforeRunId },
    });
    setBusyRunId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title:
          errorDisplayMessage(squashAtomCommandFailure(result), m) ?? m(msg("An error occurred.")),
      });
    }
  };

  const completeDrag = (runId: RunId, insertIndex: number | null) => {
    setDragState(null);
    dragArmedRunIdRef.current = null;
    if (insertIndex === null || busyRunId !== null) return;
    const draggedIndex = queued.findIndex(({ run }) => run.id === runId);
    if (draggedIndex === -1) return;
    if (insertIndex === draggedIndex || insertIndex === draggedIndex + 1) return;
    void move(runId, queued[insertIndex]?.run.id ?? null);
  };

  const sendQueuedMessage = async (queuedRunId: RunId) => {
    const queuedItem = queued.find(({ run }) => run.id === queuedRunId);
    if (
      !queuedItem ||
      !canSendRun(queuedItem.startsOwnTurn, queuedItem.stopBlocksPromotion) ||
      steerInFlightRef.current
    )
      return;
    steerInFlightRef.current = true;
    setBusyRunId(queuedRunId);
    const result = workflow?.canSendNow
      ? await resume({
          environmentId: props.environmentId,
          input: { threadId: props.threadId, runId: queuedRunId },
        })
      : activeRun !== null
        ? await promote({
            environmentId: props.environmentId,
            input: { threadId: props.threadId, queuedRunId, targetRunId: activeRun.id },
          })
        : null;
    steerInFlightRef.current = false;
    setBusyRunId(null);
    if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: m(msg("Could not send queued message")),
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, m) ?? error.message)
            : m(msg("An error occurred.")),
      });
    }
  };

  useImperativeHandle(ref, () => ({
    steerNext(repeat) {
      const next = queued[0];
      if (!next) return optimisticQueued.length > 0;
      if (
        next.run.id === props.editingRunId ||
        !canSendRun(next.startsOwnTurn, next.stopBlocksPromotion)
      )
        return true;
      if (!repeat && busyRunId === null) void sendQueuedMessage(next.run.id);
      return true;
    },
    // Leave the key to caret navigation while editing.
    editLatest(repeat) {
      const latest = queued.at(-1);
      if (
        !latest ||
        latest.context?.guest !== undefined ||
        props.editingRunId !== null ||
        props.isSavingEdit === true ||
        props.editBlockedReason !== null ||
        busyRunId !== null
      ) {
        return false;
      }
      if (!repeat) {
        setExpanded(true);
        props.onEditQueuedRun({
          runId: latest.run.id,
          messageId: latest.run.userMessageId,
          text: latest.text,
          attachments: latest.attachments,
        });
      }
      return true;
    },
  }));

  if (items.length === 0) return null;

  const remove = async (runId: RunId) => {
    setBusyRunId(runId);
    await cancel({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, runId },
    });
    setBusyRunId(null);
  };

  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root
        role="region"
        aria-label={translateScienceCopy(
          msg`${{ length: items.length }} queued message${{ value2: items.length === 1 ? "" : "s" }}`,
        )}
        data-thread-queue="true"
        data-chat-composer-collapsed-controls="true"
        className="relative z-0"
      >
        <span className="sr-only" aria-live="polite">
          {items.length} queued
        </span>
        <ComposerBanner.Row
          render={<button type="button" />}
          aria-label={
            expanded
              ? translateScienceCopy(msg("Collapse queued messages"))
              : translateScienceCopy(msg("Expand queued messages"))
          }
          aria-expanded={expanded}
          aria-controls={queueListId}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => setExpanded((value) => !value)}
        >
          <ComposerBanner.Icon>
            <ListOrderedIcon />
          </ComposerBanner.Icon>
          <ComposerBanner.Content className="text-muted-foreground">
            <T>Queued</T>
          </ComposerBanner.Content>
          <ComposerBanner.Actions>
            <ComposerBanner.Count>{items.length}</ComposerBanner.Count>
            <ComposerBanner.ToggleIcon expanded={expanded} />
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
        <ComposerBanner.Scroll className={cn("max-h-32", !expanded && "hidden")}>
          <ComposerBanner.Children render={<ol />} id={queueListId}>
            {items.map((item, position) => {
              const previewText = isAttachmentOnlyBootstrapPrompt(item.text)
                ? ""
                : trimMessageText(
                    composerFileLinksToPlainText(
                      replaceComposerContextReferences(item.text, (reference) => reference.label),
                    ),
                  );
              const rowRunId = item.runId;
              const rowServerIndex = item.serverIndex;
              const isEditing = rowRunId !== null && rowRunId === props.editingRunId;
              const sentText = {
                text: item.message?.text ?? item.text,
                attachments: item.attachments,
              };
              const movesCommandFirst =
                isSlashCommand(sentText) && parseGoalCommand(sentText) === null;
              const shortcut = rowServerIndex === 0 ? steerLabel : null;
              const sendTooltip = shortcut
                ? workflow?.canSendNow
                  ? gt`Start a turn with this message (${{ shortcut }})`
                  : workflow?.promoteSkipsCompaction
                    ? gt`Skip compaction and send this message (${{ shortcut }})`
                    : movesCommandFirst
                      ? gt`Move this command to the front of the queue (${{ shortcut }})`
                      : gt`Send into the current turn (${{ shortcut }})`
                : workflow?.canSendNow
                  ? gt`Start a turn with this message`
                  : workflow?.promoteSkipsCompaction
                    ? gt`Skip compaction and send this message`
                    : movesCommandFirst
                      ? gt`Move this command to the front of the queue`
                      : gt`Send into the current turn`;
              const rowDraggable =
                rowRunId !== null && rowServerIndex !== null && canReorder && busyRunId === null;
              return (
                <ComposerBanner.Row
                  render={<li />}
                  key={item.key}
                  aria-label={translateScienceCopy(
                    msg`Queued message ${{ value1: position + 1 }} of ${{ length: items.length }}, not sent`,
                  )}
                  aria-posinset={position + 1}
                  aria-setsize={items.length}
                  aria-current={isEditing ? "true" : undefined}
                  className={cn(
                    "group/queued relative rounded-sm",
                    isEditing && "bg-accent text-accent-foreground",
                    dragState !== null && dragState.runId === item.runId && "opacity-50",
                  )}
                  draggable={rowDraggable}
                  onDragStart={(event) => {
                    if (item.runId === null || dragArmedRunIdRef.current !== item.runId) {
                      event.preventDefault();
                      return;
                    }
                    event.dataTransfer.setData(QUEUED_RUN_DRAG_TYPE, item.runId);
                    event.dataTransfer.effectAllowed = "move";
                    setDragState({ runId: item.runId, insertIndex: null });
                  }}
                  onDragEnd={() => {
                    dragArmedRunIdRef.current = null;
                    setDragState(null);
                  }}
                  onDragOver={(event) => {
                    if (dragState === null || item.serverIndex === null) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    const rect = event.currentTarget.getBoundingClientRect();
                    const insertIndex =
                      event.clientY < rect.top + rect.height / 2
                        ? item.serverIndex
                        : item.serverIndex + 1;
                    if (dragState.insertIndex !== insertIndex) {
                      setDragState({ runId: dragState.runId, insertIndex });
                    }
                  }}
                  onDrop={(event) => {
                    if (dragState === null) return;
                    event.preventDefault();
                    completeDrag(dragState.runId, dragState.insertIndex);
                  }}
                >
                  {item.serverIndex !== null && dragState?.insertIndex === item.serverIndex ? (
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-x-0 top-0 h-0.5 rounded bg-primary/70"
                    />
                  ) : null}
                  {item.serverIndex === queued.length - 1 &&
                  dragState?.insertIndex === queued.length ? (
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 rounded bg-primary/70"
                    />
                  ) : null}
                  <ComposerBanner.Icon aria-hidden={false}>
                    {items.length > 1 &&
                    canReorder &&
                    rowRunId !== null &&
                    rowServerIndex !== null ? (
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={translateScienceCopy(
                          msg`Reorder queued message ${{ value1: position + 1 }} of ${{ length: items.length }} (drag, or press the arrow keys)`,
                        )}
                        className="group/grip cursor-grab active:cursor-grabbing"
                        // Not `disabled`: that drops keyboard focus mid-move and breaks repeated arrow presses.
                        aria-disabled={busyRunId !== null || undefined}
                        onPointerDown={() => {
                          if (busyRunId === null) dragArmedRunIdRef.current = rowRunId;
                        }}
                        onKeyDown={(event) => {
                          if (busyRunId !== null) return;
                          if (event.key === "ArrowUp" && rowServerIndex > 0) {
                            event.preventDefault();
                            void move(rowRunId, queued[rowServerIndex - 1]?.run.id ?? null);
                          }
                          if (event.key === "ArrowDown" && rowServerIndex < queued.length - 1) {
                            event.preventDefault();
                            void move(rowRunId, queued[rowServerIndex + 2]?.run.id ?? null);
                          }
                        }}
                      >
                        <span className="text-xs font-medium tabular-nums group-hover/queued:hidden group-focus-visible/grip:hidden">
                          {position + 1}
                        </span>
                        <GripVerticalIcon className="hidden group-hover/queued:block group-focus-visible/grip:block" />
                      </Button>
                    ) : items.length > 1 ? (
                      <span className="px-1.5 font-medium tabular-nums">{position + 1}</span>
                    ) : null}
                  </ComposerBanner.Icon>
                  <QueuedMessage
                    environmentId={props.environmentId}
                    message={item.message}
                    previewText={previewText}
                    thumbnails={item.thumbnails}
                    timestampFormat={props.timestampFormat}
                    onOpenThread={props.onOpenThread}
                    onImageExpand={props.onImageExpand}
                  >
                    {canSendRun(item.startsOwnTurn, item.stopBlocksPromotion) && !isEditing ? (
                      <>
                        <Tooltip>
                          <TooltipTrigger render={<span className="flex shrink-0" />}>
                            <Button
                              size="xs"
                              variant="ghost-muted"
                              disabled={item.runId === null || busyRunId !== null}
                              onClick={() => {
                                if (item.runId !== null) {
                                  void sendQueuedMessage(item.runId);
                                }
                              }}
                            >
                              <ArrowUpIcon />
                              <T>Send now</T>
                              {rowServerIndex === 0 && steerKeyParts ? (
                                <span aria-hidden className="inline-flex pointer-coarse:hidden">
                                  <KbdGroup>
                                    {steerKeyParts.map((part, index) => (
                                      <Kbd key={index === steerKeyParts.length - 1 ? "key" : part}>
                                        {part === "Enter" ? "\u21b5" : part}
                                      </Kbd>
                                    ))}
                                  </KbdGroup>
                                </span>
                              ) : null}
                            </Button>
                          </TooltipTrigger>
                          <TooltipPopup>{sendTooltip}</TooltipPopup>
                        </Tooltip>
                      </>
                    ) : null}
                    {item.pending ? (
                      <span className="flex items-center gap-1 px-1">
                        <Clock3Icon aria-hidden className="size-3" />
                        <T>Saving</T>
                      </span>
                    ) : null}
                    {isEditing ? (
                      <>
                        <span className="sr-only">
                          <T>Editing in the composer</T>
                        </span>
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label={translateScienceCopy(msg("Cancel editing queued message"))}
                          disabled={props.isSavingEdit === true}
                          onClick={props.onCancelEdit}
                        >
                          <T>Cancel</T>
                        </Button>
                      </>
                    ) : (
                      <>
                        <SharedTooltipTrigger
                          render={<span className="flex shrink-0" />}
                          label={
                            props.editBlockedReason ??
                            translateScienceCopy(
                              msg`Edit in the composer${{
                                value1:
                                  item.serverIndex === queued.length - 1 && props.editShortcutLabel
                                    ? ` (${props.editShortcutLabel})`
                                    : "",
                              }}`,
                            )
                          }
                        >
                          <Button
                            size="icon-xs"
                            variant="ghost-muted"
                            aria-label={translateScienceCopy(msg("Edit queued message"))}
                            disabled={
                              item.runId === null ||
                              !item.editable ||
                              busyRunId !== null ||
                              props.isSavingEdit === true ||
                              props.editBlockedReason !== null
                            }
                            onClick={() => {
                              if (item.runId !== null && item.messageId !== null) {
                                props.onEditQueuedRun({
                                  runId: item.runId,
                                  messageId: item.messageId,
                                  text: item.text,
                                  attachments: item.attachments,
                                });
                              }
                            }}
                          >
                            <PencilIcon />
                          </Button>
                        </SharedTooltipTrigger>
                        <SharedTooltipTrigger
                          label={<T>Remove from queue</T>}
                          render={
                            <Button
                              size="icon-xs"
                              variant="ghost-muted"
                              aria-label={translateScienceCopy(msg("Remove queued message"))}
                              disabled={item.runId === null || busyRunId !== null}
                              onClick={() => {
                                if (item.runId !== null) void remove(item.runId);
                              }}
                            />
                          }
                        >
                          <XIcon />
                        </SharedTooltipTrigger>
                      </>
                    )}
                  </QueuedMessage>
                </ComposerBanner.Row>
              );
            })}
          </ComposerBanner.Children>
        </ComposerBanner.Scroll>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

type QueuedRunMessage = NonNullable<ThreadQueueProjection["messages"][number]>;

function QueuedMessage(props: {
  readonly environmentId: EnvironmentId;
  readonly message: QueuedRunMessage | undefined;
  readonly previewText: string;
  readonly thumbnails: ReadonlyArray<ChatImageAttachment>;
  readonly timestampFormat: TimestampFormat;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
  readonly onImageExpand: (preview: ExpandedImagePreview) => void;
  readonly children: ReactNode;
}) {
  const presentation = props.message ? resolveUserMessagePresentation(props.message) : null;
  const attribution = presentation?.attribution ?? null;
  const scheduledTaskId = presentation?.scheduledTaskId;
  const senderThreadId = props.message?.senderThreadId;
  const senderRef =
    props.message?.linkedSender ??
    (senderThreadId === undefined ? null : scopeThreadRef(props.environmentId, senderThreadId));
  const [expanded, setExpanded] = useState(false);
  const taskTitle = useScheduledTaskTitle(props.environmentId, scheduledTaskId);
  const senderTitle = useQuietThreadShellSelector(
    attribution === "agent" ? senderRef : null,
    (shell) => shell?.title.trim(),
  );
  const linkedSenderEnvironment = useEnvironmentLabel(
    props.message?.linkedSender?.environmentId ?? null,
  );
  const summaryText = assistantCitationsToPlainText(props.previewText).trim();
  const fold =
    attribution === "automation"
      ? {
          icon: CalendarClockIcon,
          label: translateScienceCopy(msg("Automation")),
          summary: taskTitle ?? summaryText.split(/\r?\n/, 1)[0] ?? "",
        }
      : attribution === "agent"
        ? {
            icon: MessagesSquareIcon,
            label:
              senderTitle ||
              props.message?.linkedSender?.title.trim() ||
              translateScienceCopy(msg("Agent")),
            summary: summaryText.split(/\r?\n/).find((line) => line.trim()) ?? "",
          }
        : null;
  const bodyVisible = fold !== null && expanded;

  return (
    <>
      <ComposerBanner.Content className="flex-col items-stretch gap-0 text-foreground/80">
        <div className="flex min-w-0 items-center gap-1">
          {attribution === "t3code" ? (
            <span className="shrink-0 text-2xs text-muted-foreground">
              <T>Sent by T3 Code</T>
            </span>
          ) : null}
          {presentation?.guestName === undefined ? null : (
            <GuestMessageName name={presentation.guestName} />
          )}
          {fold ? (
            <FoldedMessageHeader
              icon={fold.icon}
              label={fold.label}
              summary={fold.summary}
              expanded={expanded}
              onToggle={() => setExpanded((value) => !value)}
              density="compact"
            />
          ) : (
            <Tooltip>
              <TooltipTrigger render={<span className="min-w-0 flex-1 truncate" />}>
                {props.thumbnails.length > 0 ? (
                  <span className="me-1 inline-flex align-middle gap-0.5">
                    {props.thumbnails.map((thumbnail) => (
                      <button
                        key={thumbnail.id}
                        type="button"
                        aria-label={translateScienceCopy(msg`Preview ${{ name: thumbnail.name }}`)}
                        disabled={!thumbnail.previewUrl}
                        className="size-4 overflow-hidden rounded border border-border/70 bg-background enabled:cursor-zoom-in"
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => {
                          const preview = buildExpandedImagePreview(props.thumbnails, thumbnail.id);
                          if (preview) props.onImageExpand(preview);
                        }}
                      >
                        {thumbnail.previewUrl ? (
                          <img
                            src={thumbnail.previewUrl}
                            alt={thumbnail.name}
                            className="size-full object-cover"
                          />
                        ) : (
                          <span
                            aria-label={thumbnail.name}
                            className="block size-full bg-muted/60"
                          />
                        )}
                      </button>
                    ))}
                  </span>
                ) : null}
                <QueuedMessageText text={props.previewText} environmentId={props.environmentId} />
              </TooltipTrigger>
              <TooltipPopup side="top" className="max-w-96 whitespace-pre-wrap break-words">
                {summaryText}
                {props.message ? (
                  <TimelineRowTimestamp
                    createdAt={DateTime.formatIso(props.message.createdAt)}
                    timestampFormat={props.timestampFormat}
                    alwaysVisible
                  />
                ) : null}
              </TooltipPopup>
            </Tooltip>
          )}
        </div>
        {bodyVisible ? (
          <div className="py-1">
            {props.thumbnails.length > 0 ? (
              <span className="flex flex-wrap gap-1">
                {props.thumbnails.map((thumbnail) => (
                  <button
                    key={thumbnail.id}
                    type="button"
                    aria-label={translateScienceCopy(msg`Preview ${{ name: thumbnail.name }}`)}
                    disabled={!thumbnail.previewUrl}
                    className="size-8 overflow-hidden rounded border border-border/70 bg-background enabled:cursor-zoom-in"
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => {
                      const preview = buildExpandedImagePreview(props.thumbnails, thumbnail.id);
                      if (preview) props.onImageExpand(preview);
                    }}
                  >
                    {thumbnail.previewUrl ? (
                      <img
                        src={thumbnail.previewUrl}
                        alt={thumbnail.name}
                        className="size-full object-cover"
                      />
                    ) : (
                      <span aria-label={thumbnail.name} className="block size-full bg-muted/60" />
                    )}
                  </button>
                ))}
              </span>
            ) : null}
            <p className="whitespace-pre-wrap wrap-anywhere">
              <QueuedMessageText text={props.previewText} environmentId={props.environmentId} />
            </p>
            {props.message ? (
              <TimelineRowTimestamp
                createdAt={DateTime.formatIso(props.message.createdAt)}
                timestampFormat={props.timestampFormat}
                alwaysVisible
              />
            ) : null}
          </div>
        ) : null}
        {attribution === "agent" &&
        senderRef &&
        (props.message?.linkedSender === undefined || linkedSenderEnvironment !== null) ? (
          <InlineButton
            tone="muted"
            onClick={() => props.onOpenThread(senderRef.threadId, senderRef.environmentId)}
          >
            <T>Open thread</T>
          </InlineButton>
        ) : null}
        {scheduledTaskId ? (
          <InlineButton
            tone="muted"
            render={
              <Link
                to="/settings/scheduled-tasks"
                search={{ environmentId: props.environmentId, taskId: scheduledTaskId }}
              />
            }
          >
            <T>Open automation</T>
          </InlineButton>
        ) : null}
      </ComposerBanner.Content>
      <ComposerBanner.Actions>{props.children}</ComposerBanner.Actions>
    </>
  );
}
