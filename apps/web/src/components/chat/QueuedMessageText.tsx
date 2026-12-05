import { markdownProseDirection } from "~/textDirection";
import { collectAssistantCitations } from "@t3tools/shared/assistantCitations";
import type { ReactNode } from "react";
import { AssistantCitationChip } from "./AssistantCitationChip";

export function QueuedMessageText({ text }: { readonly text: string }) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const { citation, start, end } of collectAssistantCitations(text)) {
    parts.push(
      text.slice(cursor, start),
      <AssistantCitationChip key={start} citation={citation} />,
    );
    cursor = end;
  }
  parts.push(text.slice(cursor));
  const prose = parts.filter((part) => typeof part === "string").join(" ");
  return <span dir={markdownProseDirection(prose)}>{parts}</span>;
}
