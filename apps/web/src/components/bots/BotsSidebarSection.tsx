import { useAtomValue } from "@effect/atom-react";
import { roomAccentHex } from "@t3tools/contracts/rooms";
import { roomGlyphLabel } from "@t3tools/client-runtime/state/room-visuals";
import { Link, useRouterState } from "@tanstack/react-router";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { useGT } from "gt-react";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useEnvironments } from "../../state/environments";
import { botsOverviewAtom } from "../../state/bots";
import { cn } from "../../lib/utils";

const BOTS_SECTION_EXPANDED_KEY = "t3.bots.sidebar.expanded";

export function BotsSidebarSection() {
  const gt = useGT();
  const overview = useAtomValue(botsOverviewAtom);
  const { environments } = useEnvironments();
  const activeBot = useRouterState({
    select: (state) =>
      state.location.pathname === "/bots" ? state.location.search.bot : undefined,
  });
  const [expanded, setExpanded] = useLocalStorage(BOTS_SECTION_EXPANDED_KEY, true, Schema.Boolean);

  if (!overview.supported) return null;
  const environmentIds = new Set(overview.entries.map((entry) => entry.environmentId));
  const labels = new Map(environments.map((env) => [env.environmentId, env.label] as const));

  return (
    <li className="list-none" data-bots-section="">
      <div className="pb-3">
        <div className="mb-1.5 flex min-h-8 items-center justify-between gap-2 pl-2.5">
          <button
            type="button"
            className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-sm py-1 text-sm text-sidebar-muted-foreground outline-hidden hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            <span>{gt`Bots`}</span>
            <ChevronDownIcon
              aria-hidden="true"
              className={cn("size-3.5 shrink-0", !expanded && "-rotate-90")}
            />
          </button>
          <Link
            to="/bots"
            aria-label={gt`New bot`}
            title={gt`New bot`}
            className="inline-flex size-7 items-center justify-center rounded-md text-sidebar-muted-foreground hover:bg-sidebar-foreground/10 hover:text-sidebar-foreground"
          >
            <PlusIcon aria-hidden="true" className="size-4" />
          </Link>
        </div>
        {expanded ? (
          <div className="flex flex-col gap-1">
            {overview.entries.map((entry) => (
              <Link
                key={`${entry.environmentId}:${entry.bot.id}`}
                to="/bots"
                search={{ bot: entry.bot.id, environment: entry.environmentId }}
                data-bot-sidebar-row=""
                className={cn(
                  "mb-0.5 flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-sidebar-row-hover",
                  activeBot === entry.bot.id && "bg-sidebar-row-active",
                )}
              >
                <span
                  className="flex size-5 shrink-0 items-center justify-center rounded-full text-3xs font-semibold text-white"
                  style={{ backgroundColor: roomAccentHex(entry.bot.accentColor) }}
                >
                  {roomGlyphLabel(entry.bot.name)}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-xs font-medium text-sidebar-foreground">
                    {entry.bot.name}
                  </span>
                  <span className="truncate text-3xs text-sidebar-muted-foreground">
                    {entry.bot.paused
                      ? gt`Paused`
                      : environmentIds.size > 1
                        ? (labels.get(entry.environmentId) ?? gt`Idle`)
                        : gt`Idle`}
                  </span>
                </span>
              </Link>
            ))}
            {overview.entries.length === 0 ? (
              <Link
                to="/bots"
                className="px-2.5 py-1 text-xs text-sidebar-muted-foreground hover:text-sidebar-foreground"
              >
                {gt`New bot`}
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}
