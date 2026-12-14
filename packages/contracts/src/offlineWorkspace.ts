import * as Schema from "effect/Schema";
import { MessageId, ProjectId, RunId, ThreadId, TurnItemId } from "./baseSchemas.ts";

const Token = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,100}$/));

export const OfflineDraft = Schema.Struct({
  id: Token,
  revision: Token,
  projectId: Schema.NullOr(ProjectId),
  threadId: Schema.NullOr(ThreadId),
  text: Schema.String.check(Schema.isMaxLength(256 * 1024)),
});
export type OfflineDraft = typeof OfflineDraft.Type;

export const OfflineDraftWrite = Schema.Struct({
  ...OfflineDraft.fields,
  previous: Schema.NullOr(Token),
});
export type OfflineDraftWrite = typeof OfflineDraftWrite.Type;

export const OfflineDraftUpdate = Schema.Union([
  Schema.TaggedStruct("snapshot", { drafts: Schema.Array(OfflineDraft) }),
  Schema.TaggedStruct("change", { draft: OfflineDraft }),
]);
export type OfflineDraftUpdate = typeof OfflineDraftUpdate.Type;

export const OfflineHistoryInput = Schema.Struct({
  threadIds: Schema.Array(ThreadId).check(Schema.isMaxLength(6)),
});
export const OfflineMessage = Schema.Struct({
  id: TurnItemId,
  messageId: MessageId,
  runId: Schema.NullOr(RunId),
  ordinal: Schema.Int,
  type: Schema.Literals(["user_message", "assistant_message"]),
  text: Schema.String,
  updatedAt: Schema.DateTimeUtcFromString,
});
export const OfflineHistory = Schema.Struct({
  threadId: ThreadId,
  messages: Schema.Array(OfflineMessage),
});
export type OfflineHistory = typeof OfflineHistory.Type;

export class OfflineWorkspaceError extends Schema.TaggedError<OfflineWorkspaceError>()(
  "OfflineWorkspaceError",
  { operation: Schema.Literals(["read", "write", "history"]), cause: Schema.Defect() },
) {
  override get message() {
    return "Could not synchronize the offline workspace.";
  }
}
