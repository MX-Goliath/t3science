import { useClientSettings } from "../../hooks/useSettings";
import { m as translateScienceCopy } from "~/i18n/messages";
import { T, msg } from "gt-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderResetCredits,
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@t3tools/contracts/providerUsageLimits";
import { remainingPercent, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { resetCreditChoices } from "@t3tools/shared/usageLimitsCopy";
import { useEffect, useState } from "react";

import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { toastManager } from "../ui/toast";
import { ResetCreditDialog, useResetCredit } from "../usage/UsageLimits";

export function providerUsageLimitColor(remainingPercent: number): string {
  if (remainingPercent > 50) return "var(--color-success)";
  if (remainingPercent >= 20) return "var(--color-warning)";
  return "var(--color-error)";
}

export function canResetLowWeeklyLimit(
  window: ServerProviderUsageWindow,
  credits: ServerProviderResetCredits | undefined,
): boolean {
  return window.kind === "weekly" && window.usedPercent > 90 && (credits?.availableCount ?? 0) > 0;
}

function UsageWindow(props: {
  window: ServerProviderUsageWindow;
  providerLabel: string;
  environmentId: EnvironmentId;
  instanceId: ProviderInstanceId;
  credits: ServerProviderResetCredits | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const redeem = useResetCredit(props.environmentId);
  const showReset = canResetLowWeeklyLimit(props.window, props.credits);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Present status updates from the reset-credit operation as toasts.
  useEffect(() => {
    if (redeem.status) toastManager.add({ type: "info", title: redeem.status });
  }, [redeem.status]);
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const remaining = remainingPercent(props.window);
  const displayed = usageLimitDisplayPercent(remaining, showUsed);
  const radius = 7.5;
  const circumference = 2 * Math.PI * radius;
  const resetTime = props.window.resetsAt
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
        new Date(props.window.resetsAt),
      )
    : null;

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) setNow(Date.now());
      }}
    >
      <PopoverTrigger
        openOnHover
        render={
          <button
            type="button"
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1 text-2xs text-muted-foreground tabular-nums outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            aria-label={translateScienceCopy(
              showUsed
                ? msg`${{ label: props.window.label }} ${{ providerLabel: props.providerLabel }} limit: ${{ used: displayed }}% used`
                : msg`${{ label: props.window.label }} ${{ providerLabel: props.providerLabel }} limit: ${{ remaining }}% remaining`,
            )}
          />
        }
      >
        <svg viewBox="0 0 20 20" className="size-4 shrink-0 -rotate-90" aria-hidden="true">
          <circle
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            stroke="currentColor"
            className="text-muted-foreground/20"
            strokeWidth="2.5"
          />
          <circle
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            stroke={providerUsageLimitColor(remaining)}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - displayed / 100)}
          />
        </svg>
        <span>{props.window.label}</span>
        <span className="font-medium text-foreground">{displayed}%</span>
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        padding="compact"
        width={showReset ? "md" : "auto"}
        tooltipStyle={!showReset}
      >
        <div className="flex flex-col gap-0.5 text-xs">
          <span>
            {showUsed ? (
              translateScienceCopy(msg`${{ used: displayed }}% used`)
            ) : (
              <>
                {remaining}
                <T>% remaining</T>
              </>
            )}
          </span>
          {resetTime ? (
            <span className="text-secondary-label">
              <T>Resets</T> {resetTime}
            </span>
          ) : null}
          {showReset && props.credits ? (
            <div className="mt-2 flex flex-col items-start gap-2 border-t border-border/60 pt-2">
              {resetCreditChoices(props.credits, { instanceId: props.instanceId }, now).map(
                (choice) => (
                  <div key={choice.key} className="flex flex-col items-start gap-2">
                    <span className="text-muted-foreground tabular-nums">{choice.summary}</span>
                    {choice.availableCount > 0 ? (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={redeem.busyKey !== null || !redeem.canManageProviders}
                        onClick={() => {
                          setOpen(false);
                          redeem.confirm(choice);
                        }}
                      >
                        {redeem.busyKey === choice.key
                          ? translateScienceCopy(msg("Using…"))
                          : choice.actionLabel}
                      </Button>
                    ) : null}
                  </div>
                ),
              )}
            </div>
          ) : null}
        </div>
      </PopoverPopup>
      <ResetCreditDialog
        open={redeem.confirming}
        onOpenChange={redeem.setConfirming}
        choice={redeem.choice}
        onConfirm={() => void redeem.redeem()}
        disabled={redeem.busyKey !== null || !redeem.canManageProviders}
      />
    </Popover>
  );
}

export function ProviderUsageLimitsMeter(props: {
  limits: ServerProviderUsageLimits;
  providerLabel: string;
  environmentId: EnvironmentId;
  instanceId: ProviderInstanceId;
}) {
  if (props.limits.unavailable || props.limits.windows.length === 0) return null;
  return (
    <div
      className="flex shrink-0 items-center gap-0.5"
      aria-label={`${props.providerLabel} limits`}
    >
      {props.limits.windows.slice(0, 2).map((window) => (
        <UsageWindow
          key={JSON.stringify([props.environmentId, props.instanceId, window.id])}
          window={window}
          providerLabel={props.providerLabel}
          environmentId={props.environmentId}
          instanceId={props.instanceId}
          credits={props.limits.resetCredits}
        />
      ))}
    </div>
  );
}
