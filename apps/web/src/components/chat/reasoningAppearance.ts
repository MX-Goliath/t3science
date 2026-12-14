import { isReasoningSelect } from "@t3tools/client-runtime/model-traits";
import type { ProviderOptionDescriptor, ProviderOptionSelection } from "@t3tools/contracts";
import { getProviderOptionCurrentValue } from "@t3tools/shared/model";

export function hasPersistentEffort(options: readonly ProviderOptionSelection[] | undefined) {
  return (
    options?.some(({ id, value }) => id === "reasoningEffort" && value === "persistent") ?? false
  );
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
