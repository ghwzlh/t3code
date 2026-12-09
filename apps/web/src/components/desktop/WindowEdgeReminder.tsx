import { createPortal } from "react-dom";
import { useState } from "react";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useEnvironments } from "../../state/environments";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useQuietThreadShells } from "../../state/entities";
import {
  desktopActivity,
  desktopActivityPriority,
  isDesktopSessionVisible,
} from "./desktopActivity";

const COLORS = {
  approval: "#d97706",
  input: "#2563eb",
  request: "#2563eb",
  failed: "#dc2626",
  limited: "#d97706",
  completed: "#16a34a",
};

export function WindowEdgeReminder() {
  const { environments } = useEnvironments();
  const enabled = environments.some(
    (environment) =>
      environment.serverConfig?.settings.edgeGlowEnabled ||
      Object.values(environment.serverConfig?.settings.projectSettingsOverrides ?? {}).some(
        (overrides) => overrides.edgeGlowEnabled,
      ),
  );
  return enabled ? <ActiveWindowEdgeReminder /> : null;
}

function ActiveWindowEdgeReminder() {
  const { environments } = useEnvironments();
  const threads = useQuietThreadShells();
  const [startedAt] = useState(Date.now);
  const now = Date.parse(useNowMinute() + ":00Z");
  const urgent = threads
    .filter((thread) => {
      const settings = environments.find(
        (environment) => environment.environmentId === thread.environmentId,
      )?.serverConfig?.settings;
      return (
        settings &&
        resolveProjectSettings(settings, thread.projectId).settings.edgeGlowEnabled &&
        isDesktopSessionVisible(thread, now) &&
        (desktopActivity(thread) !== "completed" ||
          Date.parse(thread.latestRun?.completedAt ?? "") > startedAt)
      );
    })
    .toSorted((a, b) => desktopActivityPriority(a) - desktopActivityPriority(b))[0];
  const status = urgent ? desktopActivity(urgent) : "ready";
  const color = status in COLORS ? COLORS[status as keyof typeof COLORS] : null;
  if (color === null) return null;
  return createPortal(
    <div
      aria-hidden="true"
      data-window-edge-reminder={status}
      className="pointer-events-none fixed inset-0 z-[80] border-2 transition-shadow duration-300 motion-reduce:transition-none"
      style={{ borderColor: color, boxShadow: `inset 0 0 20px ${color}60` }}
    />,
    document.body,
  );
}
