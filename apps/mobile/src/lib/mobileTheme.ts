// The theme derivation is shared with apps/mobile-nitro.
export * from "@t3tools/shared/mobileTheme";

import {
  MOBILE_THEME_OPTIONS as sharedThemeOptions,
  DEFAULT_MOBILE_THEME_ID,
} from "@t3tools/shared/mobileTheme";
import { msg } from "gt-react-native";
import { m } from "../i18n/messages";

export const MOBILE_THEME_OPTIONS = sharedThemeOptions.map((option) =>
  option.id === DEFAULT_MOBILE_THEME_ID ? { ...option, label: m(msg("T3 Science")) } : option,
);
