import { markdownProseDirection } from "~/textDirection";
import { collectAssistantCitations } from "@t3tools/shared/assistantCitations";
import type { ReactNode } from "react";
import { AssistantCitationChip } from "./AssistantCitationChip";

import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { collectModelMentionsOutsideCodeBlocks } from "@t3tools/client-runtime/composer-model-mentions";
import { ModelMentionChip } from "./ModelMentionChip";

export function QueuedMessageText(props: {
  readonly text: string;
  readonly environmentId: EnvironmentId;
}) {
  const { text } = props;
  const chips: Array<{ start: number; end: number; node: ReactNode }> = [];
  for (const { citation, start, end } of collectAssistantCitations(text)) {
    chips.push({ start, end, node: <AssistantCitationChip key={start} citation={citation} /> });
  }
  for (const mention of collectModelMentionsOutsideCodeBlocks(text)) {
    chips.push({
      start: mention.start,
      end: mention.end,
      node: (
        <ModelMentionChip
          key={mention.start}
          environmentId={props.environmentId}
          instanceId={mention.instanceId}
          model={mention.model}
          source={mention.source}
        />
      ),
    });
  }
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const chip of chips.toSorted((left, right) => left.start - right.start)) {
    if (chip.start < cursor) continue;
    parts.push(text.slice(cursor, chip.start), chip.node);
    cursor = chip.end;
  }
  parts.push(text.slice(cursor));
  const prose = parts.filter((part) => typeof part === "string").join(" ");
  return <span dir={markdownProseDirection(prose)}>{parts}</span>;
}
