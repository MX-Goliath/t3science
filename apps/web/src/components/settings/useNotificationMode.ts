import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import type { ClientSettings } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { useState } from "react";

import {
  hasDesktopNotifications,
  hasNotificationSound,
  unlockNotificationAudio,
} from "../../threadNotifications";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

/**
 * The thread notification setting for any row that edits it. `setMode` asks for permission first
 * and leaves the setting alone when it is refused, with the reason in `permissionMessage`.
 */
export function useNotificationMode() {
  const gt = useGT();
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const updateSettings = useUpdateScopedSettings();
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);

  const setMode = async (value: ClientSettings["notificationMode"]) => {
    setPermissionMessage(null);
    if (hasNotificationSound(value)) unlockNotificationAudio();
    if (hasDesktopNotifications(value)) {
      const native = window.desktopBridge?.notifications;
      if (!native && (typeof Notification === "undefined" || !window.isSecureContext)) {
        setPermissionMessage(
          gt`Notifications need a supported browser over HTTPS, or the desktop app. Sound only is still available.`,
        );
        return;
      }
      setRequesting(true);
      const permission = await settlePromise(async () =>
        native
          ? (await native.isSupported())
            ? "granted"
            : "denied"
          : Notification.requestPermission(),
      );
      setRequesting(false);
      if (permission._tag === "Failure") {
        setPermissionMessage(gt`Notifications are unavailable. Sound only is still available.`);
        return;
      }
      if (permission.value !== "granted") {
        setPermissionMessage(
          native
            ? gt`System notifications are unavailable. Check that libnotify is installed and notifications are enabled in your desktop settings.`
            : gt`Allow notifications in your browser or system settings, then choose this option again. Sound only is still available.`,
        );
        return;
      }
    }
    updateSettings({ notificationMode: value });
  };

  return { mode, setMode, requesting, permissionMessage };
}
