import { m as translateScienceCopy } from "~/i18n/messages";
import { useLayoutEffect } from "react";
import { type StoreApi, useStore } from "zustand";
import { msg } from "gt-react";
import { useApplyThreadModelPick } from "./useApplyThreadModelPick";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useComposerDraftStore } from "../../composerDraftStore";
import { usePreviousEffort } from "./ReasoningSettingsCard";
import { hasPersistentEffort } from "./reasoningAppearance";
import { scienceModelEffortLabel } from "./scienceModelPresets";
import { TraitsPicker } from "./ScienceTraitsPicker";
import { ScienceModelPresetsCard, ScienceManualModelCard } from "./ScienceModelPresetsCard";
import type { ChatComposerProps } from "./ChatComposer";
import { hasSelectableReasoningLevels, type PromptUltrathink } from "./ScienceTraitsPicker";
import { useComposerMenuState } from "./useComposerMenuState";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { type AppModelOption } from "../../modelSelection";
import { CircleAlertIcon } from "lucide-react";
import { CompactComposerControlsMenu } from "./ScienceCompactComposerControlsMenu";
import { ComposerControl } from "./ComposerControl";
import {
  ComposerPermissionsSection,
  ComposerFooterModeControls,
  ComposerModelPicker,
  type RuntimeModeOption,
} from "./ScienceComposerFooterControls";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  type ProviderDriverKind,
  type ProviderInstanceId,
} from "@t3tools/contracts/providerInstance";
import { type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { type ServerProvider } from "@t3tools/contracts/server";
import type { ScienceModelPreset, EffortDisplay } from "@t3tools/contracts/settings";
import { cn } from "~/lib/utils";
import {
  renderProviderTraitsMenuContent,
  renderProviderTraitsPicker,
} from "./ScienceComposerProviderState";
import type { useComposerProviderModel } from "./useComposerProviderModel";
import { resolveComposerControlsOwnership } from "./ScienceComposerControlsOwnership";

/**
 * The composer footer controls: model picker, traits, mode controls and the overflow menu for
 * blocks that do not fit. Rendered in the expanded footer or the resting controls host.
 */
// Model and effort sit a word space apart, so hover and open states brighten text, not a box.
const TEXT_CONTROL_STATES =
  "hover:bg-transparent data-pressed:bg-transparent data-popup-open:bg-transparent data-pressed:text-foreground data-popup-open:text-foreground";

export function ComposerControlsBar(props: {
  environmentId: EnvironmentId;
  workspaceCwd: string | null;
  scienceModelPresets?: readonly ScienceModelPreset[];
  sciencePresetsManual?: boolean;
  routeKind: ChatComposerProps["routeKind"];
  routeThreadRef: ChatComposerProps["routeThreadRef"];
  draftId: ChatComposerProps["draftId"];
  selectedProvider: ProviderDriverKind;
  selectedInstanceId: ProviderInstanceId;
  selectedModel: string;
  modelReset: ChatComposerProps["modelReset"];
  selectedProviderModels: ServerProvider["models"];
  composerModelOptions: ReturnType<typeof useComposerProviderModel>["composerModelOptions"];
  reportedModelSelection: ChatComposerProps["reportedModelSelection"];
  promptUltrathink: PromptUltrathink;
  onPromptEdit: (edit: (prompt: string) => string) => void;
  includePlanAgent?: boolean | undefined;
  effortDisplay: EffortDisplay;
  compatibleRuntimeMode: RuntimeMode;
  permissionsShownInStrip: boolean;
  defaultRuntimeMode: RuntimeMode | undefined;
  compatibleRuntimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  handleRuntimeModeChange: (mode: RuntimeMode) => void;
  composerControlsCollapsed: boolean;
  composerControlsHidden: boolean;
  restingHiddenBlockCount: number;
  iconOnlyBlockCount: number;
  showProviderUnavailable: boolean;
  providerSetupInstanceId: ProviderInstanceId | undefined;
  onOpenProviderSetup: ChatComposerProps["onOpenProviderSetup"];
  onAddProvider?: (() => void) | undefined;
  providerCatalogPending: boolean;
  isSendBusy: boolean;
  multipleModelsEnabled: boolean;
  multipleModelSelections: ChatComposerProps["multipleModelSelections"];
  onMultipleModelSelectionsChange: ChatComposerProps["onMultipleModelSelectionsChange"];
  selectedModelSelection: ModelSelection;
  onProviderModelSelect: ChatComposerProps["onProviderModelSelect"];
  activeThreadModelSelection: ChatComposerProps["activeThreadModelSelection"];
  selectedModelForPickerWithCustomFallback: string;
  lockedProvider: ChatComposerProps["lockedProvider"];
  lockedContinuationGroupKey: string | null;
  providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  keybindings: ChatComposerProps["keybindings"];
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>;
  terminalOpen: boolean;
  modelPickerOpen: StoreApi<boolean>;
  modelPickerIconClassName: string | undefined;
  getModelDisabledReason: ChatComposerProps["getModelDisabledReason"];
}) {
  const {
    environmentId,
    routeKind,
    routeThreadRef,
    draftId,
    selectedProvider,
    selectedInstanceId,
    selectedModel,
    selectedProviderModels,
    composerModelOptions,
    reportedModelSelection,
    promptUltrathink,
    onPromptEdit,
    includePlanAgent,
    compatibleRuntimeMode,
    defaultRuntimeMode,
    compatibleRuntimeModeOptions,
    handleRuntimeModeChange,
    composerControlsCollapsed,
    composerControlsHidden,
    restingHiddenBlockCount: measuredHiddenBlockCount,
    iconOnlyBlockCount,
    showProviderUnavailable,
    providerSetupInstanceId,
    onOpenProviderSetup,
    onAddProvider,
    providerCatalogPending,
    isSendBusy,
    multipleModelsEnabled,
    multipleModelSelections,
    onMultipleModelSelectionsChange,
    selectedModelSelection,
    onProviderModelSelect,
    activeThreadModelSelection,
    selectedModelForPickerWithCustomFallback,
    lockedProvider,
    lockedContinuationGroupKey,
    providerInstanceEntries,
    keybindings,
    modelOptionsByInstance,
    terminalOpen,
    modelPickerOpen: pickerStore,
    modelPickerIconClassName,
    getModelDisabledReason,
  } = props;
  const modelPickerOpen = useStore(pickerStore);
  const onModelPickerOpenChange = pickerStore.setState;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- close the portaled picker before hidden controls paint
  useLayoutEffect(() => {
    if (composerControlsHidden && modelPickerOpen) pickerStore.setState(false);
  }, [composerControlsHidden, modelPickerOpen, pickerStore]);
  const applyThreadModelPick = useApplyThreadModelPick();
  const applyRouteThreadModelPick = useStableCallback(() => applyThreadModelPick(routeThreadRef));
  const presets = props.scienceModelPresets ?? [];
  const presetsEnabled = presets.length === 6;
  const presetsActive = presetsEnabled && !props.sciencePresetsManual && !multipleModelSelections;
  const modelLabel =
    selectedProviderModels.find((model) => model.slug === selectedModel)?.name ?? selectedModel;
  // The popup unmounts between picks. Keep the return level with the composer.
  const previousEffort = usePreviousEffort(
    JSON.stringify([
      environmentId,
      draftId ?? routeThreadRef.threadId,
      selectedInstanceId,
      selectedModel,
    ]),
  );
  const modelHasEffort = hasSelectableReasoningLevels({
    provider: selectedProvider,
    model: selectedModel,
    models: selectedProviderModels,
    modelOptions: composerModelOptions?.[selectedInstanceId],
    includePlanAgent,
    ...(selectedProvider === "opencode" ? { descriptorIds: ["variant"] } : {}),
  });
  const providerTraitsMenuContent = renderProviderTraitsMenuContent({
    provider: selectedProvider,
    instanceId: selectedInstanceId,
    ...(routeKind === "server"
      ? { threadRef: routeThreadRef, onDraftModelOptionsChange: applyRouteThreadModelPick }
      : {}),
    ...(routeKind === "draft" && draftId ? { draftId } : {}),
    model: selectedModel,
    models: selectedProviderModels,
    modelOptions: composerModelOptions?.[selectedInstanceId],
    reportedModelSelection,
    promptUltrathink,
    onPromptEdit,
    includePlanAgent,
    ...(modelHasEffort
      ? {
          isComposerOwned: true,
          previousEffort,
          onOpenModelPicker: () => onModelPickerOpenChange(true),
          modelReset: props.modelReset,
        }
      : {}),
  });
  const customReasoningContent = presetsActive ? (
    <ScienceModelPresetsCard
      presets={presets}
      selection={selectedModelSelection}
      entries={providerInstanceEntries}
      models={modelOptionsByInstance}
      modelLabel={modelLabel}
      disabled={providerCatalogPending || isSendBusy}
      disabledReason={getModelDisabledReason}
      onSelect={(selection) => {
        onPromptEdit((prompt) => prompt.replace(/^Ultrathink:\s*/i, ""));
        onMultipleModelSelectionsChange(null);
        onProviderModelSelect(selection.instanceId, selection.model, {
          sciencePreset: selection,
          focusComposer: false,
        });
      }}
      onOpenModelPicker={() => onModelPickerOpenChange(true)}
      modelReset={props.modelReset}
      onModelOptionsChange={(options) => {
        useComposerDraftStore
          .getState()
          .setProviderModelOptions(
            routeKind === "draft" && draftId ? draftId : routeThreadRef,
            selectedProvider,
            options,
            {
              instanceId: selectedInstanceId,
              model: selectedModel,
              persistSticky: !hasPersistentEffort(options),
            },
          );
        if (routeKind === "server") applyRouteThreadModelPick();
      }}
    />
  ) : presetsEnabled && !modelHasEffort ? (
    <>
      <ScienceManualModelCard
        modelLabel={modelLabel}
        modelReset={props.modelReset}
        onOpenModelPicker={() => onModelPickerOpenChange(true)}
      />
      {providerTraitsMenuContent}
    </>
  ) : undefined;
  const renderTraitsPicker = (input: Parameters<typeof renderProviderTraitsPicker>[0]) =>
    customReasoningContent ? (
      <TraitsPicker
        {...input}
        customReasoningContent={customReasoningContent}
        customTriggerLabel={
          presetsActive
            ? (scienceModelEffortLabel(selectedModelSelection, providerInstanceEntries) ?? "")
            : translateScienceCopy(msg("Model"))
        }
      />
    ) : (
      renderProviderTraitsPicker(input)
    );
  const hasReasoningLevels =
    Boolean(customReasoningContent) || ((routeKind === "server" || !!draftId) && modelHasEffort);
  const [effortMenuOpen, setEffortMenuOpen] = useComposerMenuState(
    composerControlsHidden || !hasReasoningLevels || modelPickerOpen,
  );
  const accessMatchesDefault = compatibleRuntimeMode === defaultRuntimeMode;
  const providerTraitsPickerInput = {
    provider: selectedProvider,
    instanceId: selectedInstanceId,
    ...(routeKind === "server"
      ? { threadRef: routeThreadRef, onDraftModelOptionsChange: applyRouteThreadModelPick }
      : {}),
    ...(routeKind === "draft" && draftId ? { draftId } : {}),
    model: selectedModel,
    models: selectedProviderModels,
    modelOptions: composerModelOptions?.[selectedInstanceId],
    reportedModelSelection,
    promptUltrathink,
    onPromptEdit,
    includePlanAgent,
    isComposerOwned: true,
    previousEffort,
    effortDisplay: props.effortDisplay,
    modelPickerOpen,
    onOpenModelPicker: () => onModelPickerOpenChange(true),
    modelReset: props.modelReset,
    triggerClassName: cn("ps-1.5 pe-1", TEXT_CONTROL_STATES),
    // Permissions always live in the effort menu, so the section never unmounts while open.
    extraMenuContent: (
      <ComposerPermissionsSection
        runtimeMode={compatibleRuntimeMode}
        runtimeModeOptions={compatibleRuntimeModeOptions}
        onRuntimeModeChange={handleRuntimeModeChange}
      />
    ),
  } satisfies Parameters<typeof renderProviderTraitsPicker>[0];
  const providerTraitsPicker = renderTraitsPicker(providerTraitsPickerInput);
  const {
    accessDisplay,
    showModeBlock,
    hiddenBlockCount: restingHiddenBlockCount,
    hiddenBlockIds: hiddenRestingBlockIds,
    traitsHidden: traitsBlockHidden,
    effortOwnsModeShortcut,
    overflowShowsPermissions,
  } = resolveComposerControlsOwnership({
    permissionsShownInStrip: props.permissionsShownInStrip,
    matchesDefault: accessMatchesDefault,
    hasTraits: providerTraitsPicker !== null,
    collapsed: composerControlsCollapsed,
    measuredHiddenBlockCount,
  });
  const restingProviderTraitsPicker = renderTraitsPicker({
    ...providerTraitsPickerInput,
    size: composerControlsCollapsed ? "xs" : "sm",
    hidden: composerControlsHidden || (traitsBlockHidden && !effortMenuOpen),
    ...(hasReasoningLevels ? { open: effortMenuOpen, onOpenChange: setEffortMenuOpen } : {}),
    extraMenuOwnsModeShortcut: effortOwnsModeShortcut,
  });
  const restingBlockDefs = [
    ...(providerTraitsPicker
      ? [
          {
            id: "traits",
            content: restingProviderTraitsPicker,
          },
        ]
      : []),
    ...(!showModeBlock
      ? []
      : [
          {
            id: "mode",
            content: (
              <ComposerFooterModeControls
                runtimeMode={compatibleRuntimeMode}
                runtimeModeOptions={compatibleRuntimeModeOptions}
                size={composerControlsCollapsed ? "xs" : "sm"}
                hidden={composerControlsHidden || restingHiddenBlockCount > 0}
                accessDisplay={accessDisplay}
                emphasized={!accessMatchesDefault}
                onRuntimeModeChange={handleRuntimeModeChange}
              />
            ),
          },
        ]),
  ];
  // Its own element, so typing (which rebuilds the controls around it) leaves it cached.
  const composerModelPicker = (
    <ComposerModelPicker
      environmentId={environmentId}
      workspaceCwd={props.workspaceCwd}
      compact={false}
      isComposerOwned
      // The trigger grows away from this edge when its model or effort label changes.
      popupAlign="start"
      disabled={providerCatalogPending || isSendBusy}
      multipleModelsEnabled={multipleModelsEnabled}
      multipleModelSelections={multipleModelSelections}
      onMultipleModelSelectionsChange={onMultipleModelSelectionsChange}
      selectedModelSelection={selectedModelSelection}
      onProviderModelSelect={onProviderModelSelect}
      activeInstanceId={
        providerCatalogPending
          ? (activeThreadModelSelection?.instanceId ?? selectedInstanceId)
          : selectedInstanceId
      }
      model={
        providerCatalogPending
          ? (activeThreadModelSelection?.model ?? selectedModelForPickerWithCustomFallback)
          : selectedModelForPickerWithCustomFallback
      }
      lockedProvider={lockedProvider}
      lockedContinuationGroupKey={lockedContinuationGroupKey}
      instanceEntries={providerInstanceEntries}
      keybindings={keybindings}
      modelOptionsByInstance={modelOptionsByInstance}
      size={composerControlsCollapsed ? "xs" : "sm"}
      triggerClassName={cn(
        "pe-1",
        TEXT_CONTROL_STATES,
        composerControlsCollapsed ? "min-w-13 shrink text-xs!" : "min-w-13",
      )}
      terminalOpen={terminalOpen}
      open={modelPickerOpen && !composerControlsHidden}
      instanceIndicatorBackground={
        composerControlsCollapsed
          ? "color-mix(in srgb, var(--chat-composer-glass-surface) var(--glass-opacity), transparent)"
          : "var(--contrast-input)"
      }
      {...(modelPickerIconClassName
        ? { activeProviderIconClassName: modelPickerIconClassName }
        : {})}
      onOpenChange={(open) => {
        if (open && hasReasoningLevels) {
          setEffortMenuOpen(!effortMenuOpen);
        } else {
          onModelPickerOpenChange(open);
        }
      }}
      getModelDisabledReason={getModelDisabledReason}
      onOpenProviderSetup={onOpenProviderSetup}
      {...(onAddProvider ? { onAddProvider } : {})}
    />
  );
  return showProviderUnavailable ? (
    <ComposerControl
      type="button"
      disabled={!providerSetupInstanceId}
      onClick={() => {
        if (providerSetupInstanceId) {
          onOpenProviderSetup(providerSetupInstanceId);
        }
      }}
      data-chat-provider-unavailable="true"
      className="shrink-0"
    >
      <CircleAlertIcon className="size-4" />
      {providerSetupInstanceId
        ? translateScienceCopy(msg("Open provider settings"))
        : translateScienceCopy(msg("No provider available"))}
    </ComposerControl>
  ) : (
    <>
      {composerModelPicker}

      <>
        {restingBlockDefs.map((def, index) => {
          const hidden = index >= restingBlockDefs.length - restingHiddenBlockCount;
          return (
            <div
              key={def.id}
              data-resting-block={def.id}
              data-composer-block-icon-only={
                index >= restingBlockDefs.length - iconOnlyBlockCount ? "true" : "false"
              }
              aria-hidden={hidden || undefined}
              inert={hidden || undefined}
              className={cn(
                "flex w-max min-w-max shrink-0 items-center gap-1",
                hidden && "pointer-events-none invisible absolute",
                index >= restingBlockDefs.length - iconOnlyBlockCount &&
                  "[&_[data-composer-control-label]]:pointer-events-none [&_[data-composer-control-label]]:invisible [&_[data-composer-control-label]]:absolute [&_[data-composer-control-label]]:w-max [&_[data-composer-control-label]]:max-w-none [&_[data-composer-control-compact-icon]]:[visibility:inherit] [&_[data-composer-control-compact-icon]]:relative",
              )}
            >
              {def.content}
            </div>
          );
        })}
        <div
          data-resting-controls-overflow
          aria-hidden={hiddenRestingBlockIds.length === 0 || undefined}
          inert={hiddenRestingBlockIds.length === 0 || undefined}
          className={cn(
            "min-w-0 shrink-0",
            hiddenRestingBlockIds.length === 0 && "pointer-events-none invisible absolute",
          )}
        >
          <CompactComposerControlsMenu
            runtimeMode={compatibleRuntimeMode}
            runtimeModeOptions={compatibleRuntimeModeOptions}
            size={composerControlsCollapsed ? "xs" : "sm"}
            hidden={composerControlsHidden || hiddenRestingBlockIds.length === 0}
            hasReasoningCard={hasReasoningLevels && hiddenRestingBlockIds.includes("traits")}
            modelPickerOpen={modelPickerOpen}
            traitsMenuContent={
              hiddenRestingBlockIds.includes("traits")
                ? (customReasoningContent ?? providerTraitsMenuContent)
                : undefined
            }
            // Permissions join the overflow only when their normal home is in it.
            showPermissions={overflowShowsPermissions}
            onRuntimeModeChange={handleRuntimeModeChange}
          />
        </div>
      </>
    </>
  );
}
