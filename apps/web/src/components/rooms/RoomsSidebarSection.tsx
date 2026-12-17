import type { RoomMemberActivity } from "@t3tools/client-runtime/state/room-visuals";
import { ChevronDownIcon, EyeIcon, EyeOffIcon, PlusIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import { useAtomValue } from "@effect/atom-react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useId } from "react";
import { useGT } from "gt-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useRoomMemberThreadsVisible } from "../../hooks/useRoomMemberThreadsVisible";
import { useEnvironments } from "../../state/environments";
import { roomActivityByRoomAtom, roomOverviewAtom, roomsList } from "../../state/rooms";
import { roomOverviewKey, type RoomOverview } from "../../state/roomsOverview";
import { cn } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { Button } from "../ui/button";
import { openCreateRoomDialog } from "./createRoomDialogBus";
import { RolesIcon } from "./RolesIcon";
import { RoomSidebarRow } from "./RoomSidebarRow";

const ROOMS_SECTION_EXPANDED_KEY = "t3.rooms.sidebar.expanded";

export function RoomsSidebarSection({
  overview: overviewOverride,
  activities: activitiesOverride,
}: {
  readonly overview?: RoomOverview | undefined;
  readonly activities?: ReadonlyMap<string, RoomMemberActivity> | undefined;
} = {}) {
  const gt = useGT();
  const storedOverview = useAtomValue(roomOverviewAtom);
  const overview = overviewOverride ?? storedOverview;
  const storedActivities = useAtomValue(roomActivityByRoomAtom);
  const activities = activitiesOverride ?? storedActivities;
  const { environments } = useEnvironments();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [expanded, setExpanded] = useLocalStorage(ROOMS_SECTION_EXPANDED_KEY, true, Schema.Boolean);
  const [memberThreadsVisible, setMemberThreadsVisible] = useRoomMemberThreadsVisible();
  const contentId = useId();
  const memberThreadsLabel = memberThreadsVisible
    ? gt`Hide room member threads`
    : gt`Show room member threads`;

  if (!overview.supported) return null;

  const createAction =
    overview.entries.length === 0 && environments.length === 0
      ? { render: <Link to="/rooms" /> }
      : { onClick: openCreateRoomDialog };
  const environmentIds = new Set(overview.entries.map((entry) => entry.environmentId));
  const labels = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );

  return (
    <li className="list-none" data-rooms-section="">
      <Link
        to="/settings/roles"
        aria-current={pathname === "/settings/roles" ? "page" : undefined}
        className="mb-2 flex h-9 items-center gap-2 rounded-lg bg-sidebar-foreground/5 px-2.5 text-sm text-sidebar-foreground outline-hidden hover:bg-sidebar-foreground/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <RolesIcon aria-hidden="true" className="size-4 shrink-0" />
        <span>{gt`Roles`}</span>
      </Link>
      <div className="pb-3">
        <div className="mb-1.5 flex min-h-8 items-center justify-between gap-2 pl-2.5">
          <button
            type="button"
            className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-sm py-1 text-sm text-sidebar-muted-foreground outline-hidden hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            aria-expanded={expanded}
            aria-controls={contentId}
            onClick={() => setExpanded((value) => !value)}
          >
            <span>{gt`Rooms`}</span>
            <ChevronDownIcon
              aria-hidden="true"
              className={cn("size-3.5 shrink-0", !expanded && "-rotate-90")}
            />
          </button>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={memberThreadsLabel}
              title={memberThreadsLabel}
              aria-pressed={memberThreadsVisible}
              onClick={() => setMemberThreadsVisible((value) => !value)}
            >
              {memberThreadsVisible ? (
                <EyeIcon aria-hidden="true" />
              ) : (
                <EyeOffIcon aria-hidden="true" />
              )}
            </Button>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`New room`}
              title={gt`New room`}
              {...createAction}
            >
              <PlusIcon aria-hidden="true" />
            </Button>
          </div>
        </div>
        <div id={contentId} hidden={!expanded}>
          {expanded ? (
            <div className="flex flex-col gap-1">
              {overview.entries.map((entry) => (
                <RoomSidebarRow
                  key={roomOverviewKey(entry.environmentId, entry.summary.id)}
                  environmentId={entry.environmentId}
                  summary={entry.summary}
                  active={pathname === `/${entry.environmentId}/rooms/${entry.summary.id}`}
                  activity={
                    activities.get(roomOverviewKey(entry.environmentId, entry.summary.id)) ?? "idle"
                  }
                  environmentLabel={
                    environmentIds.size > 1 ? labels.get(entry.environmentId) : undefined
                  }
                />
              ))}
              {overview.entries.length === 0 && overview.failedEnvironmentIds.length > 0 ? (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 px-2.5 py-1 text-xs text-sidebar-muted-foreground"
                >
                  <span>{gt`Could not load rooms.`}</span>
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    onClick={() => {
                      for (const environmentId of overview.failedEnvironmentIds) {
                        appAtomRegistry.refresh(roomsList({ environmentId, input: {} }));
                      }
                    }}
                  >
                    {gt`Retry`}
                  </Button>
                </div>
              ) : overview.entries.length === 0 && overview.isPending ? (
                <p className="px-2.5 py-1 text-xs text-sidebar-muted-foreground">
                  {gt`Loading rooms…`}
                </p>
              ) : null}
              <Button variant="dashed" {...createAction}>
                <PlusIcon aria-hidden="true" />
                <span>{gt`Create a room`}</span>
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}
