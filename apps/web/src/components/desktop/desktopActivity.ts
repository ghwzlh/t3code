import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { msg } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";

export function desktopActivity(thread: EnvironmentThreadShell) {
  const status = resolveThreadListRowStatus(thread);
  return status === "ready" && hasUnseenCompletion(thread) ? "completed" : status;
}

const PRIORITY = [
  "approval",
  "input",
  "action",
  "request",
  "failed",
  "limited",
  "completed",
  "preparing",
  "working",
  "waiting",
  "connecting",
  "reconnecting",
  "offline",
  "ready",
] as const;

export function desktopActivityPriority(thread: EnvironmentThreadShell) {
  return PRIORITY.indexOf(desktopActivity(thread));
}

export function isDesktopSessionVisible(thread: EnvironmentThreadShell, now: number) {
  return (
    !thread.archivedAt &&
    !thread.deletedAt &&
    (!thread.snoozedUntil || Date.parse(thread.snoozedUntil) <= now)
  );
}

const LABELS = {
  approval: msg("Waiting for approval"),
  input: msg("Waiting for your answer"),
  action: msg({
    context: "thread status: the agent waits until the user does something outside the thread",
  })`Needs you`,
  request: msg("Subagent request"),
  failed: msg("Run failed"),
  limited: msg("Usage limit reached"),
  completed: msg("Completed"),
  preparing: msg("Starting"),
  working: msg("Working"),
  waiting: msg("Waiting"),
  connecting: msg("Connecting"),
  reconnecting: msg("Reconnecting"),
  offline: msg("Offline"),
  ready: msg("Ready"),
};

export function desktopActivityLabel(
  status: ReturnType<typeof desktopActivity>,
  resolve: MessageResolver,
) {
  return resolve(LABELS[status]);
}
