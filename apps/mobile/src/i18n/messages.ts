import type { M } from "gt-react-native";

import { mSource } from "gt-react-native";

export type MessageResolver = M;

export let m: M = mSource;
export function setScienceMessages(messages: M) {
  m = messages;
}
