import { useEffect, useState } from "react";
import * as Option from "effect/Option";
import { UsageDay } from "@t3tools/contracts/usage";
import { type DesktopTraySnapshot } from "@t3tools/contracts/ipc";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import { useClientSettings } from "../../hooks/useSettings";
import { useTheme } from "../../hooks/useTheme";
import { getThemeDefinition, getThemeColorsForMode } from "../../themePalette";
import { useQuietThreadShells } from "../../state/entities";
import { useQuietThreadShell } from "../../state/entities";
import { readUsagePagePreferences } from "../usage/usagePagePreferences";
import { useThreadProjection } from "../../state/entities";
import { useEnvironmentThread } from "../../state/threads";
import { mergeAnsweredUsage } from "@t3tools/client-runtime/state/usage-selection";
import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import { useUsage } from "../../state/usage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useEnvironments, useEnvironmentProviders } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import {
  desktopActivity,
  desktopActivityPriority,
  desktopActivityLabel,
  isDesktopSessionVisible,
} from "./desktopActivity";

export function TraySessionCoordinator() {
  const enabled = useClientSettings((settings) => settings.desktopTrayEnabled);
  return enabled ? <ActiveTraySessions /> : null;
}

function ActiveTraySessions() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { theme, themeHalves, resolvedTheme } = useTheme();
  const definition = getThemeDefinition(themeHalves?.[resolvedTheme] ?? theme);
  const colors = definition ? getThemeColorsForMode(definition, resolvedTheme) : null;
  const threads = useQuietThreadShells();
  const { environments } = useEnvironments();
  const providers = useEnvironmentProviders();
  const now = Date.parse(useNowMinute() + ":00Z");
  const closeToTray = useClientSettings((settings) => settings.desktopCloseToTray);
  const sort = useClientSettings((settings) => settings.desktopTraySort);
  const hiddenEnvironments = useClientSettings(
    (settings) => settings.desktopTrayHiddenEnvironments,
  );
  const [panelOpen, setPanelOpen] = useState(false);
  const [preferences, setPreferences] = useState(readUsagePagePreferences);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [preview, setPreview] = useState<DesktopTraySnapshot["preview"]>(null);
  const [summary, setSummary] = useState<readonly string[]>([]);
  const [trend, setTrend] = useState<DesktopTraySnapshot["trend"]>(null);
  const reportPreview = useStableCallback((key: string, text: string) => setPreview({ key, text }));
  const reportSummary = useStableCallback(
    (lines: readonly string[], nextTrend: DesktopTraySnapshot["trend"]) => {
      setSummary((current) =>
        current.length === lines.length && current.every((line, index) => line === lines[index])
          ? current
          : lines,
      );
      setTrend((current) =>
        JSON.stringify(current) === JSON.stringify(nextTrend) ? current : nextTrend,
      );
    },
  );
  const bridge = window.desktopBridge;
  const snapshot = {
    enabled: true,
    dark: resolvedTheme === "dark",
    colors: colors
      ? {
          background: colors.canvas,
          foreground: colors.text,
          border: colors.border,
          accent: colors.accent,
        }
      : null,
    closeToTray,
    emptyLabel: gt`No active sessions`,
    previewLabel: gt`Point to a session to read its latest reply.`,
    quitLabel: gt`Quit T3 Code`,
    preview: panelOpen ? preview : null,
    summary: panelOpen ? summary : [],
    trend: panelOpen ? trend : null,
    title: "T3 Code",
    usageLabel: gt`Usage`,
    sessions: threads
      .filter(
        (thread) =>
          isDesktopSessionVisible(thread, now) &&
          !hiddenEnvironments.includes(thread.environmentId),
      )
      .toSorted(
        (a, b) =>
          (sort === "status" ? desktopActivityPriority(a) - desktopActivityPriority(b) : 0) ||
          b.updatedAt.localeCompare(a.updatedAt),
      )
      .slice(0, 100)
      .map((thread) => ({
        key: threadKey({ environmentId: thread.environmentId, threadId: thread.id }),
        title: thread.title.slice(0, 500),
        detail: [
          environments.find((env) => env.environmentId === thread.environmentId)?.label,
          providers
            .get(thread.environmentId)
            ?.find((provider) => provider.instanceId === thread.providerInstanceId)?.displayName,
        ]
          .filter(Boolean)
          .join(" · ")
          .slice(0, 500),
        status: desktopActivityLabel(desktopActivity(thread), m),
        urgent: desktopActivityPriority(thread) < 5,
        activity:
          desktopActivityPriority(thread) < 5
            ? ("attention" as const)
            : desktopActivity(thread) === "completed"
              ? ("completed" as const)
              : ["preparing", "working", "connecting", "reconnecting"].includes(
                    desktopActivity(thread),
                  )
                ? ("working" as const)
                : ("idle" as const),
      })),
    usage: [...providers.entries()]
      .filter(([environmentId]) => !hiddenEnvironments.includes(environmentId))
      .flatMap(([environmentId, list]) =>
        list
          .filter(
            (provider) => !preferences.hiddenProviders?.some((kind) => kind === provider.driver),
          )
          .flatMap((provider) =>
            provider.usageLimits?.needsUsageAccess
              ? [
                  gt`${{ provider: provider.displayName ?? provider.driver }}: usage access required`,
                ]
              : provider.usageLimits?.unavailable
                ? [gt`${{ provider: provider.displayName ?? provider.driver }}: quota unavailable`]
                : (provider.usageLimits?.windows ?? []).map((window) =>
                    gt`${{ provider: provider.displayName ?? provider.driver }} · ${{ environment: environments.find((env) => env.environmentId === environmentId)?.label ?? "" }} · ${{ window: window.label }}: ${{ percent: Math.round(window.usedPercent) }}% used`.slice(
                      0,
                      500,
                    ),
                  ),
          ),
      )
      .slice(0, 100),
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes existing connection state to the native tray
  useEffect(() => {
    void bridge
      ?.setTraySessions?.(snapshot)
      .catch((error: unknown) => console.error("[tray]", error));
  }, [bridge, snapshot]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to native tray selections and releases the tray on unmount
  useEffect(() => {
    const unsubscribe = bridge?.onTrayAction?.((action) => {
      if (action === "panel:open") {
        setPreferences(readUsagePagePreferences());
        setPanelOpen(true);
      } else if (action === "panel:closed") {
        setPanelOpen(false);
        setPreviewKey(null);
        setPreview(null);
        setSummary([]);
        setTrend(null);
      } else if (action.startsWith("preview:")) setPreviewKey(action.slice(8));
      else if (action === "usage") void navigate({ to: "/usage" });
      else if (action === "home") void navigate({ to: "/" });
      else {
        const ref = parseThreadKey(action);
        if (ref)
          void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
      }
    });
    return () => {
      unsubscribe?.();
      void bridge
        ?.setTraySessions?.({
          enabled: false,
          dark: false,
          colors: null,
          closeToTray: false,
          emptyLabel: "",
          previewLabel: "",
          quitLabel: "",
          preview: null,
          summary: [],
          trend: null,
          title: "",
          usageLabel: "",
          sessions: [],
          usage: [],
        })
        .catch((error: unknown) => console.error("[tray]", error));
    };
  }, [bridge, navigate]);
  return panelOpen ? (
    <>
      <TrayUsage onChange={reportSummary} />
      {previewKey && snapshot.sessions.some((session) => session.key === previewKey) ? (
        <TrayReply key={previewKey} sessionKey={previewKey} onChange={reportPreview} />
      ) : null}
    </>
  ) : null;
}

function TrayReply({
  sessionKey,
  onChange,
}: {
  sessionKey: string;
  onChange: (key: string, text: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const ref = parseThreadKey(sessionKey);
  const shell = useQuietThreadShell(ref);
  const detail = useEnvironmentThread(ref?.environmentId ?? null, ref?.threadId ?? null);
  const thread = useThreadProjection(ref);
  const item = thread?.projection.visibleTurnItems.findLast(
    (entry) =>
      entry.item.type === "assistant_message" &&
      !entry.item.streaming &&
      entry.item.phase !== "commentary",
  )?.item;
  const text =
    item?.type === "assistant_message"
      ? item.text.slice(-8000)
      : thread
        ? (shell?.runtime?.lastError ?? gt`No reply yet.`)
        : Option.isSome(detail.error)
          ? threadErrorText(detail.error.value, messages)
          : gt`Loading reply…`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forwards only the selected detail stream to the native panel
  useEffect(() => {
    onChange(sessionKey, text.slice(-8000));
  }, [sessionKey, text, onChange]);
  return null;
}

function TrayUsage({
  onChange,
}: {
  onChange: (lines: readonly string[], trend: DesktopTraySnapshot["trend"]) => void;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const hiddenEnvironments = useClientSettings(
    (settings) => settings.desktopTrayHiddenEnvironments,
  );
  const [preferences] = useState(readUsagePagePreferences);
  const [days] = useState(() => {
    const date = new Date();
    return Array.from({ length: 7 }, (_, index) => {
      const value = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 6 + index);
      return UsageDay.make(
        [
          value.getFullYear(),
          String(value.getMonth() + 1).padStart(2, "0"),
          String(value.getDate()).padStart(2, "0"),
        ].join("-"),
      );
    });
  });
  const day = days[6]!;
  const view = useUsage(
    {
      sinceDay: days[0]!,
      untilDay: day,
      timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    new Set(
      environments
        .filter((environment) => !hiddenEnvironments.includes(environment.environmentId))
        .map((environment) => environment.environmentId),
    ),
    new Set(preferences.hiddenProviders),
  );
  const answered = view.environments.some(
    (environment) =>
      environment.summary !== null && !hiddenEnvironments.includes(environment.environmentId),
  );
  const today = mergeAnsweredUsage(
    view.selectedEnvironments,
    (bucket) => bucket.day === day && !preferences.hiddenProviders?.includes(bucket.provider),
  );
  const cost = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(
    today.costUsd,
  );
  const tokens = new Intl.NumberFormat().format(today.totalTokens);
  const trend: DesktopTraySnapshot["trend"] = answered
    ? {
        label: gt`Last 7 days`,
        costLabel: gt`Known cost (USD)`,
        tokensLabel: gt`Tokens`,
        points: days.map((value) => {
          const daily = view.merged.daily.find((entry) => entry.day === value);
          return { day: value, costUsd: daily?.costUsd ?? 0, totalTokens: daily?.totalTokens ?? 0 };
        }),
      }
    : null;
  const lines = !answered
    ? [gt`Usage unavailable`]
    : [
        gt`Today: ${{ tokens }} tokens`,
        today.costQuality.unpricedShare >= 1
          ? gt`Cost unavailable`
          : gt`Known cost today: ${{ cost }}`,
        ...(view.isPartial || today.costQuality.unpricedShare > 0
          ? [gt`Some usage or pricing is unavailable.`]
          : []),
      ];
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes usage only while the native panel is open
  useEffect(() => {
    onChange(lines, trend);
  }, [lines, trend, onChange]);
  return null;
}
