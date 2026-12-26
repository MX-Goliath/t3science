import { surfaceShortcutKey } from "~/lib/surfaceShortcutKey";
import { serviceTierSpeed } from "@t3tools/client-runtime/model-traits";
import { m as translateScienceCopy } from "~/i18n/messages";
import { T, msg, useGT } from "gt-react";
import type { ProviderOptionDescriptor } from "@t3tools/contracts/model";
import { ChevronRightIcon, InfinityIcon, RotateCcwIcon, ZapIcon } from "lucide-react";

import { useState } from "react";
import { sliderChoices } from "./reasoningAppearance";
import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import styles from "./ReasoningSettingsCard.module.css";
import { ModelName } from "./ModelName";

type SelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;

export function usePreviousEffort(scope: string) {
  const [saved, setSaved] = useState<{ scope: string; value: string | null }>();
  return {
    value: saved?.scope === scope ? saved.value : null,
    remember: (value: string | null) => setSaved({ scope, value }),
  };
}

export type PreviousEffort = ReturnType<typeof usePreviousEffort>;

export interface ModelResetAction {
  readonly label: string;
  readonly disabledReason: string | null;
  readonly onReset: () => void;
}

export function ReasoningSettingsCard(props: {
  effort: SelectDescriptor;
  value: string | null;
  previousEffort?: PreviousEffort;
  presetLabels?: readonly { model: string; effort: string; ultra: boolean }[];
  valueLabel?: string;
  hasSelection?: boolean;
  ultra?: boolean;
  speed: ProviderOptionDescriptor | null;
  speedValue: string | boolean | undefined;
  modelLabel: string;
  effortDisabled: boolean;
  selectionDisabled?: boolean;
  optionDisabledReasons?: readonly (string | null)[];
  onEffortChange: (value: string) => void;
  onSpeedChange: (value: string | boolean) => void;
  onReset: () => void;
  modelReset?: ModelResetAction;
  onOpenModelPicker?: (() => void) | undefined;
}) {
  const gt = useGT();
  const choices = sliderChoices(props.effort);
  const persistentLabel =
    props.effort.id === "reasoningEffort"
      ? props.effort.options.find((option) => option.id === "persistent")?.label
      : undefined;
  const canPersist = choices.length > 0 && !!persistentLabel;
  const persistent = canPersist && props.value === "persistent";
  const sliderValue = persistent ? props.previousEffort?.value : props.value;
  const selectedIndex = choices.findIndex((option) => option.id === sliderValue);
  const fallback = Math.max(
    0,
    choices.findIndex((option) => option.isDefault),
  );
  const current = selectedIndex < 0 ? fallback : selectedIndex;
  // A drag previews each stop locally. Only the release should switch the thread's model.
  const [drag, setDrag] = useState<{ position: number; preview: number | null } | null>(null);
  const preview = drag?.preview ?? null;
  const previewing = preview !== null && !!choices[preview];
  const index = previewing ? preview : current;
  const progress = choices.length > 1 ? index / (choices.length - 1) : 0;
  const position = { translate: `calc(${progress * 100}% + ${0.75 - 1.5 * progress}rem) 0` };
  const hasSelection = previewing || props.hasSelection !== false;
  const showPersistent = persistent && !previewing;
  const optionLabel =
    previewing || selectedIndex >= 0 ? choices[index]!.label : (props.value ?? "Default");
  const preset = previewing ? props.presetLabels?.[index] : undefined;
  const label = showPersistent
    ? persistentLabel
    : previewing
      ? (preset?.effort ?? optionLabel)
      : (props.valueLabel ?? optionLabel);
  const modelLabel = preset?.model ?? props.modelLabel;
  const ultra =
    !showPersistent &&
    (previewing
      ? (preset?.ultra ?? choices[index]?.id === "ultra")
      : (props.ultra ?? props.value === "ultra"));
  const usageNotice = gt`Uses up your limit faster`;
  const togglePersistent = () => {
    if (persistent) {
      props.onEffortChange(choices[current]!.id);
    } else {
      props.previousEffort?.remember(choices[current]!.id);
      props.onEffortChange("persistent");
    }
  };
  const select = (next: number) => {
    const option = choices[next];
    if (option && !props.optionDisabledReasons?.[next] && option.id !== props.value) {
      props.onEffortChange(option.id);
    }
  };
  const speedChoices =
    props.speed?.type === "select"
      ? props.speed.options.map((option) => ({ value: option.id, label: option.label }))
      : props.speed
        ? [
            { value: false, label: translateScienceCopy(msg("Normal")) },
            { value: true, label: translateScienceCopy(msg("Fast")) },
          ]
        : [];
  const speedIndex = speedChoices.findIndex((option) => option.value === props.speedValue);
  const currentSpeed = speedChoices[speedIndex];
  const nextSpeed = speedChoices[(speedIndex + 1) % speedChoices.length];
  const speedTier =
    props.speed?.type === "select"
      ? serviceTierSpeed(props.speed.options[speedIndex])
      : currentSpeed?.value === true
        ? "fast"
        : null;
  const accelerated = speedTier !== null;

  return (
    <div
      className={cn(styles.card, "w-70 max-w-full overflow-clip px-2 py-2")}
      data-effort-ultra={ultra}
      data-persistent={showPersistent}
    >
      <div className="grid grid-cols-[1.75rem_minmax(0,1fr)_1.75rem] items-start gap-1">
        {props.speed && nextSpeed ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className={styles.icon}
                  data-speed-active={accelerated}
                  aria-pressed={accelerated}
                  aria-label={translateScienceCopy(
                    msg`Speed: ${{ value1: currentSpeed?.label ?? "Default" }}. Switch to ${{ label: nextSpeed.label }}`,
                  )}
                  onClick={() => props.onSpeedChange(nextSpeed.value)}
                />
              }
            >
              <ZapIcon
                className={cn(
                  styles.label,
                  "size-3.5",
                  accelerated && "fill-current",
                  speedTier === "ultrafast" && "drop-shadow-sm",
                )}
              />
            </TooltipTrigger>
            <TooltipPopup side="top">
              <T>Speed:</T> {currentSpeed?.label ?? translateScienceCopy(msg("Default"))}{" "}
              <T>· Switch to</T> {nextSpeed.label}
            </TooltipPopup>
          </Tooltip>
        ) : (
          <span />
        )}
        <div className="relative grid min-h-13 min-w-0 content-center justify-items-center gap-0.5 pb-3 pt-0.5">
          {label ? (
            <span
              className={cn(
                styles.label,
                styles.effort,
                "max-w-full truncate text-base font-medium leading-5",
              )}
              aria-live="polite"
            >
              {label}
            </span>
          ) : null}
          <div className="grid w-full min-w-0 justify-items-center">
            {props.onOpenModelPicker ? (
              <button
                type="button"
                onClick={props.onOpenModelPicker}
                aria-label={translateScienceCopy(msg`Change model: ${{ modelLabel }}`)}
                className="group/model flex max-w-full items-center rounded-sm text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <ModelName>{modelLabel}</ModelName>
                <ChevronRightIcon className="size-3 shrink-0 transition-transform duration-150 group-hover/model:translate-x-0.5 motion-reduce:transition-none" />
              </button>
            ) : (
              <span className="max-w-full truncate text-xs text-muted-foreground">
                {modelLabel}
              </span>
            )}
          </div>
        </div>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                className={cn(styles.icon, "group/reset")}
                aria-label={
                  props.modelReset?.label ?? translateScienceCopy(msg("Reset effort and speed"))
                }
                disabled={props.effortDisabled || Boolean(props.modelReset?.disabledReason)}
                onClick={props.onReset}
              />
            }
          >
            <RotateCcwIcon className="size-3.5 transition-transform duration-200 group-active/reset:-rotate-90 motion-reduce:transition-none" />
          </TooltipTrigger>
          <TooltipPopup side="top">
            {props.modelReset?.disabledReason ??
              props.modelReset?.label ??
              translateScienceCopy(msg("Reset effort and speed"))}
          </TooltipPopup>
        </Tooltip>
      </div>
      <div className="relative flex h-7 items-center gap-3" dir="ltr">
        {canPersist ? <div aria-hidden className={styles.persistentTrack} /> : null}
        <div
          className={cn(
            styles.slider,
            "relative h-6 min-w-0 flex-1 rounded-full",
            props.effortDisabled && "opacity-50",
          )}
        >
          <div
            className={cn(
              styles.rail,
              "pointer-events-none absolute inset-0 overflow-clip rounded-full bg-foreground/10",
            )}
          >
            {hasSelection ? (
              <div
                className={cn(styles.fill, "absolute inset-y-0 right-full w-full overflow-clip")}
                style={position}
              >
                {ultra ? <span aria-hidden className={styles.sparkles} /> : null}
              </div>
            ) : null}
          </div>
          <div
            className={cn(
              !props.presetLabels && styles.ticks,
              "pointer-events-none absolute inset-y-0 inset-x-3",
            )}
          >
            {choices.map((option, tick) => (
              <span
                key={option.id}
                style={{ left: `${(tick * 100) / Math.max(1, choices.length - 1)}%` }}
                className={cn(
                  "absolute top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full transition-colors duration-150 motion-reduce:transition-none",
                  props.optionDisabledReasons?.[tick] && "opacity-30",
                  showPersistent || (hasSelection && tick <= index)
                    ? "bg-white/55"
                    : "bg-foreground/25",
                )}
              />
            ))}
          </div>
          {hasSelection ? (
            <div
              className={cn(styles.thumb, "pointer-events-none absolute inset-0")}
              style={position}
            >
              <span className="absolute top-1/2 size-7 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-sm" />
            </div>
          ) : null}
          <input
            type="range"
            className={cn(
              styles.range,
              "absolute inset-0 m-0 size-full cursor-pointer touch-pan-y opacity-0 disabled:cursor-not-allowed",
            )}
            aria-label={props.effort.label}
            aria-valuetext={showPersistent ? persistentLabel : optionLabel}
            min={0}
            max={Math.max(0, choices.length - 1)}
            step={1}
            value={drag?.position ?? current}
            disabled={
              props.effortDisabled || props.selectionDisabled || (choices.length < 2 && !persistent)
            }
            onKeyDown={(event) => {
              if (event.key === "Escape" || event.key === "Tab") return;
              event.stopPropagation();
              const { key } = event;
              if (key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
                for (const letter of [key.toLowerCase(), surfaceShortcutKey(event.nativeEvent)]) {
                  if (!letter) continue;
                  for (let offset = 1; offset <= choices.length; offset++) {
                    const next = (index + offset) % choices.length;
                    if (
                      !props.optionDisabledReasons?.[next] &&
                      choices[next]?.label.toLowerCase().startsWith(letter)
                    ) {
                      event.preventDefault();
                      select(next);
                      return;
                    }
                  }
                }
              }
              const backward = ["ArrowLeft", "ArrowDown", "PageDown", "End"].includes(key);
              if (!backward && !["ArrowRight", "ArrowUp", "PageUp", "Home"].includes(key)) return;
              event.preventDefault();
              const direction = backward ? -1 : 1;
              const fromEdge = key === "Home" || key === "End" || !hasSelection || persistent;
              let next = fromEdge ? (backward ? choices.length - 1 : 0) : index + direction;
              while (props.optionDisabledReasons?.[next]) next += direction;
              select(next);
            }}
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag({ position: current, preview: null });
            }}
            onPointerUp={(event) => {
              if (!drag || !event.isPrimary) return;
              setDrag(null);
              select(event.currentTarget.valueAsNumber);
            }}
            onLostPointerCapture={() => setDrag(null)}
            onChange={(event) => {
              const next = event.currentTarget.valueAsNumber;
              if (!drag) select(next);
              else
                setDrag({
                  position: next,
                  preview: props.optionDisabledReasons?.[next] ? drag.preview : next,
                });
            }}
          />
        </div>
        {canPersist ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className={cn(styles.icon, styles.infinity)}
                  data-persistent-toggle
                  aria-label={persistentLabel}
                  aria-pressed={showPersistent}
                  aria-description={usageNotice}
                  disabled={props.effortDisabled}
                  onClick={togglePersistent}
                />
              }
            >
              <InfinityIcon aria-hidden className="size-4.5" />
            </TooltipTrigger>
            <TooltipPopup side="top">
              {persistentLabel} · {usageNotice}
            </TooltipPopup>
          </Tooltip>
        ) : null}
      </div>
      {props.effortDisabled ? (
        <p className="mt-3 text-xs text-muted-foreground">
          <T>Remove “ultrathink” from your message to change reasoning effort.</T>
        </p>
      ) : null}
    </div>
  );
}
