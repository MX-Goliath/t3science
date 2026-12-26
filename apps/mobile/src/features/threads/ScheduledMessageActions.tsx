import { m as translateScienceCopy } from "../../i18n/messages";
import { T, msg } from "gt-react-native";
import { useRef } from "react";
import { Pressable } from "react-native";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";

import * as Dialog from "../../components/ui/Dialog";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { appAtomRegistry } from "../../state/atom-registry";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import {
  threadOutboxRevision,
  updateThreadOutboxMessage,
  type QueuedThreadMessage,
} from "../../state/thread-outbox";
import { removeThreadOutboxMessage } from "../../state/thread-outbox-removal";
import {
  dispatchingQueuedMessageIdsAtom,
  holdEditingQueuedMessage,
  releaseEditingQueuedMessage,
} from "../../state/use-thread-outbox";

export function ScheduledMessageActions(props: { readonly message: QueuedThreadMessage }) {
  const { message } = props;
  const canOperate = useEnvironmentScope(message.environmentId, AuthOrchestrationOperateScope);
  const busy = useRef(false);
  const act = async (action: string) => {
    if (
      busy.current ||
      !readEnvironmentScope(message.environmentId, AuthOrchestrationOperateScope) ||
      appAtomRegistry.get(dispatchingQueuedMessageIdsAtom)[message.messageId]
    )
      return;
    busy.current = true;
    holdEditingQueuedMessage(message.messageId);
    const revision = threadOutboxRevision(message.messageId);
    try {
      if (action === "cancel") await removeThreadOutboxMessage(message, revision);
      else if (action === "send") {
        const { scheduledAt: _, ...immediate } = message;
        await updateThreadOutboxMessage(immediate, revision);
      }
    } catch (error) {
      Dialog.alert(
        translateScienceCopy(msg("Could not change scheduled message")),
        error instanceof Error ? error.message : String(error),
      );
    }
    busy.current = false;
    releaseEditingQueuedMessage(message.messageId);
  };
  return (
    <Menu
      actions={[
        {
          id: "send",
          title: translateScienceCopy(msg("Send now")),
          attributes: { disabled: !canOperate },
        },
        {
          id: "cancel",
          title: translateScienceCopy(msg("Cancel scheduled send")),
          attributes: { disabled: !canOperate, destructive: true },
        },
      ]}
      onPressAction={({ nativeEvent }) => void act(nativeEvent.event)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={translateScienceCopy(msg("Scheduled message actions"))}
        className="py-1"
      >
        <Text className="font-t3-medium text-xs text-foreground-secondary">
          <T>Scheduled ·</T>{" "}
          {new Date(message.scheduledAt!).toLocaleString([], {
            dateStyle: "short",
            timeStyle: "short",
          })}
        </Text>
      </Pressable>
    </Menu>
  );
}
