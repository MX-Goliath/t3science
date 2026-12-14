import { useRef } from "react";

export function useSciencePickerPlacement() {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const placement = {
    anchor: () =>
      triggerRef.current?.closest<HTMLElement>(
        "[data-chat-composer-footer-controls], [data-chat-composer-resting-controls]",
      ) ?? triggerRef.current,
    collisionAvoidance: { side: "flip", align: "shift", fallbackAxisSide: "none" },
  } as const;
  return { triggerRef, placement };
}

/**
 * Where the permissions control lives, which blocks overflow, and which menu answers the
 * composer.mode shortcut. Blocks are ordered [traits, mode]; the last block overflows first.
 * The rule: Permissions have exactly one visible home and composer.mode exactly one target.
 */
export function resolveComposerControlsOwnership(input: {
  readonly permissionsShownInStrip: boolean;
  /** Non-default permissions show their label when there is room. */
  readonly matchesDefault: boolean;
  /** The model has an effort (traits) menu, which then always holds Permissions. */
  readonly hasTraits: boolean;
  readonly collapsed: boolean;
  /** How many trailing blocks the width measurement moved into the overflow menu. */
  readonly measuredHiddenBlockCount: number;
}) {
  const accessDisplay = !input.matchesDefault
    ? input.collapsed
      ? ("icon" as const)
      : ("label" as const)
    : ("icon" as const);
  const showModeBlock = !input.permissionsShownInStrip;
  const blockIds = [
    ...(input.hasTraits ? ["traits" as const] : []),
    ...(showModeBlock ? ["mode" as const] : []),
  ];
  const hiddenFor = (count: number) => blockIds.slice(blockIds.length - count);
  const overflowShowsPermissionsFor = (hidden: ReadonlyArray<string>) =>
    showModeBlock && hidden.includes(input.hasTraits ? "traits" : "mode");
  const overflowHasContent = (hidden: ReadonlyArray<string>) =>
    hidden.includes("traits") || overflowShowsPermissionsFor(hidden);

  let hiddenBlockCount = Math.min(input.measuredHiddenBlockCount, blockIds.length);
  // An overflow menu with nothing in it must not exist: overflow one more block instead.
  while (
    hiddenBlockCount > 0 &&
    hiddenBlockCount < blockIds.length &&
    !overflowHasContent(hiddenFor(hiddenBlockCount))
  ) {
    hiddenBlockCount += 1;
  }
  const hiddenBlockIds = hiddenFor(hiddenBlockCount);
  const modeHidden = hiddenBlockIds.includes("mode");
  const traitsHidden = hiddenBlockIds.includes("traits");
  return {
    accessDisplay,
    showModeBlock,
    hiddenBlockCount,
    hiddenBlockIds,
    traitsHidden,
    modeHidden,
    /**
     * The effort chip answers composer.mode while the permissions chip is overflowed, until the
     * effort chip overflows too; then the overflow menu (which holds Permissions) answers it.
     */
    effortOwnsModeShortcut: input.hasTraits && modeHidden && !traitsHidden,
    overflowShowsPermissions: overflowShowsPermissionsFor(hiddenBlockIds),
  };
}
