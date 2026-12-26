import { m as translateScienceCopy } from "~/i18n/messages";
import { msg } from "gt-react";
import { isReasoningSelect } from "@t3tools/client-runtime/model-traits";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScienceModelPreset } from "@t3tools/contracts/settings";
import {
  getProviderOptionDescriptors,
  getProviderOptionCurrentValue,
  getProviderOptionCurrentLabel,
} from "@t3tools/shared/model";
import { getProviderModelCapabilities } from "../../providerModels";
import type { ProviderInstanceEntry } from "../../providerInstances";
import type { ModelEsque } from "./providerIconUtils";
import { getReasoningAppearance, inheritScienceModel } from "./reasoningAppearance";
import { withImplicitFastModeDefault } from "@t3tools/shared/model";

// Older clients allowed the chat-only Persistent mode to be saved in a preset.
export function sciencePresetSelection(preset: ScienceModelPreset) {
  return preset.modelSelection && inheritScienceModel(preset.modelSelection);
}

export function scienceModelEffort(
  selection: ModelSelection,
  entries: readonly ProviderInstanceEntry[],
) {
  const entry = entries.find((entry) => entry.instanceId === selection.instanceId);
  if (!entry) return { label: null, ultra: false };
  const caps = getProviderModelCapabilities(entry.models, selection.model, entry.driverKind, true);
  const descriptors = getProviderOptionDescriptors({ caps, selections: selection.options });
  const appearance = getReasoningAppearance(descriptors);
  const descriptor = descriptors.find(
    (option) => option.type === "select" && isReasoningSelect(option),
  );
  return {
    ultra: appearance.ultra,
    label: appearance.label ?? (descriptor ? getProviderOptionCurrentLabel(descriptor) : null),
  };
}

export function scienceModelEffortLabel(
  selection: ModelSelection,
  entries: readonly ProviderInstanceEntry[],
) {
  return scienceModelEffort(selection, entries).label;
}

export function sciencePresetMatches(
  preset: ModelSelection | null,
  current: ModelSelection,
  entries: readonly ProviderInstanceEntry[],
) {
  if (!preset || preset.instanceId !== current.instanceId || preset.model !== current.model)
    return false;
  const entry = entries.find((entry) => entry.instanceId === current.instanceId);
  if (!entry) return false;
  const caps = getProviderModelCapabilities(entry.models, current.model, entry.driverKind, true);
  const expected = getProviderOptionDescriptors({
    caps,
    selections: withImplicitFastModeDefault(caps, preset.options),
  });
  const actual = getProviderOptionDescriptors({
    caps,
    selections: withImplicitFastModeDefault(caps, current.options),
  });
  return expected
    .filter((descriptor) => descriptor.id !== "serviceTier" && descriptor.id !== "fastMode")
    .every(
      (descriptor) =>
        getProviderOptionCurrentValue(descriptor) ===
        getProviderOptionCurrentValue(actual.find((option) => option.id === descriptor.id)),
    );
}

export function sciencePresetDisabledReason(
  selection: ModelSelection | null,
  entries: readonly ProviderInstanceEntry[],
  models: ReadonlyMap<ProviderInstanceId, readonly ModelEsque[]>,
  getModelDisabledReason: (instanceId: ProviderInstanceId, model: string) => string | null,
) {
  if (!selection) return translateScienceCopy(msg("Configure this preset in Settings → Science"));
  const entry = entries.find((entry) => entry.instanceId === selection.instanceId);
  if (
    !entry?.enabled ||
    !entry.isAvailable ||
    !models
      .get(selection.instanceId)
      ?.some((model) => model.slug === selection.model && !model.isUnavailable)
  ) {
    return translateScienceCopy(msg("This model is unavailable in this environment"));
  }
  return getModelDisabledReason(selection.instanceId, selection.model);
}

export function stepScienceModelPreset(input: {
  presets: readonly ScienceModelPreset[];
  selection: ModelSelection;
  entries: readonly ProviderInstanceEntry[];
  models: ReadonlyMap<ProviderInstanceId, readonly ModelEsque[]>;
  getModelDisabledReason: (instanceId: ProviderInstanceId, model: string) => string | null;
  direction: 1 | -1;
}) {
  const selections = input.presets.map(sciencePresetSelection);
  const matches = selections.map((selection) =>
    sciencePresetMatches(selection, input.selection, input.entries),
  );
  const current = matches.indexOf(true);
  const start = current < 0 ? (input.direction > 0 ? -1 : 0) : current;
  for (let offset = 1; offset <= input.presets.length; offset++) {
    const index = (start + input.direction * offset + input.presets.length) % input.presets.length;
    if (matches[index] && index !== current) continue;
    const selection = selections[index];
    if (
      selection &&
      !sciencePresetDisabledReason(
        selection,
        input.entries,
        input.models,
        input.getModelDisabledReason,
      )
    )
      return selection;
  }
  return null;
}
