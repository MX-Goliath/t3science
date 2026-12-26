import { m as translateScienceCopy } from "~/i18n/messages";
import { msg } from "gt-react";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { getDisplayModelName, type ModelEsque } from "./providerIconUtils";
export function resolveContextWindowModelDisplayName(
  selection: ModelSelection | null | undefined,
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>,
): string | null {
  if (!selection) {
    return null;
  }

  const selectedModel = modelOptionsByInstance
    .get(selection.instanceId)
    ?.find((model) => model.slug === selection.model);

  return selectedModel ? getDisplayModelName(selectedModel) : selection.model;
}

export function formatContextWindowCompactionMessage(
  modelDisplayName: string | null | undefined,
  autoCompactThreshold?: number | null,
): string {
  if (typeof autoCompactThreshold === "number" && autoCompactThreshold > 0) {
    return translateScienceCopy(
      msg`Compacts automatically at about ${{ value1: autoCompactThreshold.toLocaleString("en-US") }} tokens.`,
    );
  }
  return modelDisplayName
    ? translateScienceCopy(
        msg`Context for ${{ modelDisplayName }} compacts automatically when needed.`,
      )
    : translateScienceCopy(msg("Context compacts automatically when needed."));
}

export function formatContextWindowCost(cost: {
  readonly amount: number;
  readonly currency: string;
}): string {
  const fractionDigits = Math.abs(cost.amount) > 0 && Math.abs(cost.amount) < 0.01 ? 4 : 2;
  return `${cost.currency} ${cost.amount.toFixed(fractionDigits)}`;
}
