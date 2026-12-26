import { isReasoningSelect } from "@t3tools/client-runtime/model-traits";
import type { ProviderOptionDescriptor, ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { createModelSelection, getProviderOptionCurrentValue } from "@t3tools/shared/model";

export function hasPersistentEffort(options: readonly ProviderOptionSelection[] | undefined) {
  return (
    options?.some(({ id, value }) => id === "reasoningEffort" && value === "persistent") ?? false
  );
}

// A Science ∞ choice belongs to the current chat, even when New chat copies its model.
export function inheritScienceModel(
  selection: ModelSelection,
  remembered?: readonly ProviderOptionSelection[],
) {
  if (!hasPersistentEffort(selection.options)) return selection;
  const options = selection.options?.filter(({ id }) => id !== "reasoningEffort") ?? [];
  const previous = remembered?.find(
    ({ id, value }) => id === "reasoningEffort" && value !== "persistent",
  );
  if (previous) options.push(previous);
  return createModelSelection(selection.instanceId, selection.model, options);
}

export function sliderChoices(descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>) {
  return descriptor.id === "reasoningEffort"
    ? descriptor.options.filter((option) => option.id !== "persistent")
    : descriptor.options;
}

export function getReasoningAppearance(descriptors: readonly ProviderOptionDescriptor[]) {
  const ultracode = descriptors.find(
    (descriptor) =>
      descriptor.id === "ultracode" &&
      descriptor.type === "boolean" &&
      descriptor.currentValue === true,
  );
  const effort = getProviderOptionCurrentValue(
    descriptors.find((descriptor) => descriptor.type === "select" && isReasoningSelect(descriptor)),
  );
  return {
    ultra: Boolean(ultracode) || effort === "ultra" || effort === "ultracode",
    label: ultracode?.label,
  };
}
