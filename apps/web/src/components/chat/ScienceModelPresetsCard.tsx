import { m as translateScienceCopy } from "~/i18n/messages";
import { msg } from "gt-react";
import { useState } from "react";
import {
  buildProviderOptionSelectionsFromDescriptors,
  getProviderOptionCurrentValue,
  getProviderOptionDescriptors,
} from "@t3tools/shared/model";
import { replaceDescriptorCurrentValue } from "@t3tools/client-runtime/model-traits";
import { getProviderModelCapabilities } from "../../providerModels";
import { withImplicitFastModeDefault } from "@t3tools/shared/model";
import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScienceModelPreset } from "@t3tools/contracts/settings";
import { ChevronRightIcon, RotateCcwIcon } from "lucide-react";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { ReasoningSettingsCard, type ModelResetAction } from "./ReasoningSettingsCard";
import { ModelName } from "./ModelName";
import {
  sciencePresetMatches,
  sciencePresetSelection,
  sciencePresetDisabledReason,
  scienceModelEffort,
  scienceModelEffortLabel,
} from "./scienceModelPresets";
import type { ModelEsque } from "./providerIconUtils";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import styles from "./ReasoningSettingsCard.module.css";
import { getReasoningAppearance } from "./reasoningAppearance";

export function ScienceModelPresetsCard(props: {
  presets: readonly ScienceModelPreset[];
  selection: ModelSelection;
  entries: readonly ProviderInstanceEntry[];
  models: ReadonlyMap<ProviderInstanceId, readonly ModelEsque[]>;
  modelLabel: string;
  disabled: boolean;
  disabledReason: (instanceId: ProviderInstanceId, model: string) => string | null;
  onSelect: (selection: ModelSelection) => void;
  onModelOptionsChange: (options: readonly ProviderOptionSelection[] | undefined) => void;
  onOpenModelPicker: () => void;
  modelReset: ModelResetAction;
}) {
  const entry = props.entries.find((entry) => entry.instanceId === props.selection.instanceId);
  const caps = entry
    ? getProviderModelCapabilities(entry.models, props.selection.model, entry.driverKind, true)
    : {};
  const descriptors = getProviderOptionDescriptors({
    caps,
    selections: withImplicitFastModeDefault(caps, props.selection.options),
  });
  const changeOption = (id: string, value: string | boolean) => {
    if (!props.disabled)
      props.onModelOptionsChange(
        buildProviderOptionSelectionsFromDescriptors(
          replaceDescriptorCurrentValue(descriptors, id, value),
        ),
      );
  };
  const speed =
    descriptors.find(
      (descriptor) => descriptor.type === "select" && descriptor.id === "serviceTier",
    ) ??
    descriptors.find(
      (descriptor) => descriptor.type === "boolean" && descriptor.id === "fastMode",
    ) ??
    null;
  const selections = props.presets.map(sciencePresetSelection);
  const [picked, setPicked] = useState(-1);
  const matches = selections.map((selection) =>
    sciencePresetMatches(selection, props.selection, props.entries),
  );
  const selected = matches[picked] ? picked : matches.indexOf(true);
  const reasons = selections.map((selection) =>
    sciencePresetDisabledReason(selection, props.entries, props.models, props.disabledReason),
  );
  const labels = selections.map((preset) => {
    const model = props.entries
      .find((entry) => entry.instanceId === preset?.instanceId)
      ?.models.find((model) => model.slug === preset?.model);
    const effort = preset && scienceModelEffort(preset, props.entries);
    return {
      model: model?.name ?? preset?.model ?? translateScienceCopy(msg("Choose model")),
      effort: effort?.label ?? "",
      ultra: effort?.ultra ?? false,
    };
  });
  return (
    <ReasoningSettingsCard
      effort={{
        id: "sciencePreset",
        label: translateScienceCopy(msg("Science preset")),
        type: "select",
        options: labels.map(({ model, effort }, index) => ({
          id: String(index),
          label: [model, effort].filter(Boolean).join(" · "),
        })),
      }}
      presetLabels={labels}
      value={selected < 0 ? props.modelLabel : String(selected)}
      valueLabel={scienceModelEffortLabel(props.selection, props.entries) ?? ""}
      hasSelection={selected >= 0}
      ultra={getReasoningAppearance(descriptors).ultra}
      speed={speed}
      speedValue={getProviderOptionCurrentValue(speed)}
      modelLabel={props.modelLabel}
      effortDisabled={false}
      selectionDisabled={props.disabled || reasons.every(Boolean)}
      onEffortChange={(value) => {
        const index = Number(value);
        const selection = selections[index];
        if (selection && !reasons[index]) {
          setPicked(index);
          props.onSelect(selection);
        }
      }}
      optionDisabledReasons={reasons}
      onSpeedChange={(value) => {
        if (speed) changeOption(speed.id, value);
      }}
      modelReset={props.modelReset}
      onReset={props.modelReset.onReset}
      onOpenModelPicker={props.onOpenModelPicker}
    />
  );
}

export function ScienceManualModelCard(props: {
  modelLabel: string;
  onOpenModelPicker: () => void;
  modelReset: ModelResetAction;
}) {
  return (
    <div className="flex w-70 max-w-full items-start justify-between gap-2 px-2 py-2">
      <button
        type="button"
        onClick={props.onOpenModelPicker}
        className="flex min-w-0 items-center text-sm"
        aria-label={translateScienceCopy(msg`Change model: ${{ modelLabel: props.modelLabel }}`)}
      >
        <ModelName>{props.modelLabel}</ModelName>
        <ChevronRightIcon className="size-3 shrink-0" />
      </button>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              className={styles.icon}
              aria-label={props.modelReset.label}
              disabled={Boolean(props.modelReset.disabledReason)}
              onClick={props.modelReset.onReset}
            />
          }
        >
          <RotateCcwIcon className="size-3.5" />
        </TooltipTrigger>
        <TooltipPopup>{props.modelReset.disabledReason ?? props.modelReset.label}</TooltipPopup>
      </Tooltip>
    </div>
  );
}
