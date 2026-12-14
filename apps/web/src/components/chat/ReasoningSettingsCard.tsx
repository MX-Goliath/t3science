import { m as translateScienceCopy } from "~/i18n/messages";
import { T, msg, useGT } from "gt-react";
import type { ProviderOptionDescriptor } from "@t3tools/contracts";
import { ChevronRightIcon, InfinityIcon, RotateCcwIcon, ZapIcon } from "lucide-react";

import { useState } from "react";
import { useDeadlinePassed } from "~/hooks/useDeadline";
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
  previousEffort: PreviousEffort;
  presetEffort?:
    | {
        descriptor: SelectDescriptor;
        value: string | null;
        onChange: (value: string) => void;
        disabled: boolean;
      }
    | undefined;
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
  const [noticeUntil, setNoticeUntil] = useState<number | null>(null);
  const noticeExpired = useDeadlinePassed(noticeUntil);
  const effort = props.presetEffort?.descriptor ?? props.effort;
  const value = props.presetEffort ? props.presetEffort.value : props.value;
  const ordinary = sliderChoices(effort);
  const canPersist =
    ordinary.length > 0 &&
    effort.options.some((option) => option.id === "persistent") &&
    effort.id === "reasoningEffort";
  const persistent = canPersist && value === "persistent";
  const choices = props.presetEffort ? props.effort.options : ordinary;
  const togglePersistent = () => {
    const change = props.presetEffort?.onChange ?? props.onEffortChange;
    if (persistent) {
      const previous = ordinary.find((option) => option.id === props.previousEffort.value);
      change((previous ?? ordinary.find((option) => option.isDefault) ?? ordinary[0]!).id);
    } else {
      props.previousEffort.remember(value);
      change("persistent");
    }
    setNoticeUntil(persistent ? null : Date.now() + 1800);
  };
  const showNotice = persistent && noticeUntil !== null && !noticeExpired;
  const persistentLabel = "Persistent";
  const usageNotice = gt`Uses up your limit faster`;
  const sliderValue = persistent && !props.presetEffort ? props.previousEffort.value : props.value;
  const selectedIndex = choices.findIndex((option) => option.id === sliderValue);
  const index = Math.max(
    0,
    selectedIndex < 0 ? choices.findIndex((option) => option.isDefault) : selectedIndex,
  );
  const progress = choices.length > 1 ? index / (choices.length - 1) : 0;
  const optionLabel = selectedIndex < 0 ? (props.value ?? "Default") : choices[index]!.label;
  const label = persistent ? persistentLabel : (props.valueLabel ?? optionLabel);
  const ultra = props.ultra ?? props.value === "ultra";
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
  const accelerated =
    currentSpeed?.value === true ||
    currentSpeed?.label === "Fast" ||
    currentSpeed?.label === "Ultrafast";

  return (
    <div
      className={cn(styles.card, "w-70 max-w-full px-2 py-2")}
      data-effort-ultra={ultra}
      data-persistent={persistent}
      data-activated={showNotice}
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
                key={String(props.speedValue)}
                className={cn(
                  styles.label,
                  "size-3.5",
                  accelerated && "fill-current",
                  currentSpeed?.label === "Ultrafast" && "drop-shadow-sm",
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
              key={label}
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
          <div className={cn(styles.model, "grid w-full min-w-0 justify-items-center")}>
            {props.onOpenModelPicker ? (
              <button
                type="button"
                onClick={props.onOpenModelPicker}
                aria-label={translateScienceCopy(
                  msg`Change model: ${{ modelLabel: props.modelLabel }}`,
                )}
                className="group/model flex max-w-full items-center rounded-sm text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <ModelName>{props.modelLabel}</ModelName>
                <ChevronRightIcon className="size-3 shrink-0 transition-transform duration-150 group-hover/model:translate-x-0.5 motion-reduce:transition-none" />
              </button>
            ) : (
              <span className="max-w-full truncate text-xs text-muted-foreground">
                {props.modelLabel}
              </span>
            )}
          </div>
          {canPersist ? (
            <span
              className={cn(
                styles.notice,
                "pointer-events-none absolute bottom-3 truncate text-xs text-muted-foreground",
              )}
              role="status"
              aria-hidden={!showNotice}
            >
              {usageNotice}
            </span>
          ) : null}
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
      <div className="relative flex items-center gap-3">
        <div
          className={cn(
            styles.slider,
            "relative h-6 min-w-0 flex-1 rounded-full bg-foreground/10",
            props.effortDisabled && "opacity-50",
          )}
        >
          <div
            className={cn(
              "pointer-events-none absolute inset-0 overflow-hidden rounded-full",
              props.hasSelection === false && "invisible",
            )}
          >
            <div
              className={cn(styles.fill, "h-full")}
              style={{ width: `calc(${progress * 100}% + ${12 - 24 * progress}px)` }}
            />
            {ultra ? <span aria-hidden className={styles.sparkles} /> : null}
          </div>
          <div
            className={cn(
              styles.ticks,
              "pointer-events-none absolute inset-y-0 inset-x-3 flex items-center justify-between",
            )}
          >
            {choices.map((option, tick) => (
              <span
                key={option.id}
                className={cn(
                  "size-1 rounded-full transition-colors duration-150 motion-reduce:transition-none",
                  props.hasSelection !== false && tick <= index
                    ? "bg-white/45"
                    : "bg-foreground/25",
                )}
              />
            ))}
          </div>
          <div
            className={cn(
              "pointer-events-none absolute inset-y-0 inset-x-3",
              props.hasSelection === false && "invisible",
            )}
          >
            <span
              className={cn(
                styles.thumb,
                "absolute top-1/2 size-7 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-sm",
              )}
              style={{ left: `${progress * 100}%` }}
            />
          </div>
          <input
            type="range"
            className={cn(
              styles.range,
              "absolute inset-0 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed",
            )}
            aria-label={props.effort.label}
            aria-valuetext={persistent ? persistentLabel : optionLabel}
            min={0}
            max={Math.max(0, choices.length - 1)}
            step={1}
            value={index}
            disabled={
              persistent || props.effortDisabled || props.selectionDisabled || choices.length < 2
            }
            onKeyDown={(event) => {
              // Let the range handle its arrow keys instead of the surrounding menu.
              if (
                props.optionDisabledReasons &&
                ["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp", "Home", "End"].includes(
                  event.key,
                )
              ) {
                event.preventDefault();
                const direction = ["ArrowLeft", "ArrowDown", "End"].includes(event.key) ? -1 : 1;
                let next =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? choices.length - 1
                      : index + direction;
                while (next >= 0 && next < choices.length) {
                  if (!props.optionDisabledReasons[next]) {
                    props.onEffortChange(choices[next]!.id);
                    break;
                  }
                  next += direction;
                }
              }
              if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation();
            }}
            onChange={(event) => {
              const option = choices[Number(event.currentTarget.value)];
              if (option) props.onEffortChange(option.id);
            }}
          />
        </div>
        {canPersist ? (
          <>
            <div aria-hidden className={styles.persistentTrack}>
              {persistent ? <span className={styles.stars} /> : null}
            </div>
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    className={cn(styles.icon, styles.infinity)}
                    data-persistent-toggle
                    aria-label={persistentLabel}
                    aria-pressed={persistent}
                    aria-description={usageNotice}
                    disabled={props.effortDisabled || props.presetEffort?.disabled}
                    onClick={togglePersistent}
                  />
                }
              >
                <InfinityIcon aria-hidden className="size-4.5" />
              </TooltipTrigger>
              <TooltipPopup side="top">{persistentLabel}</TooltipPopup>
            </Tooltip>
          </>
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
