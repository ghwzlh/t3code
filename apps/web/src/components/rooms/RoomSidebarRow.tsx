import { roomStatusLabels } from "@t3tools/client-runtime/state/rooms";
import type { RoomMemberActivity } from "@t3tools/client-runtime/state/room-visuals";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RoomSummary } from "@t3tools/contracts/rooms";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { cn } from "../../lib/utils";
import { RoomActivityDot, RoomAvatarStack, RoomEnvironmentTag } from "./RoomAvatar";

export function RoomSidebarRow({
  environmentId,
  summary,
  active,
  activity,
  environmentLabel,
}: {
  readonly environmentId: EnvironmentId;
  readonly summary: RoomSummary;
  readonly active: boolean;
  readonly activity: RoomMemberActivity;
  readonly environmentLabel?: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const label =
    summary.status !== "active"
      ? m(roomStatusLabels[summary.status])
      : activity === "needs-you"
        ? gt`Needs you`
        : activity === "working"
          ? gt`Working`
          : gt`Idle`;

  return (
    <Link
      to="/$environmentId/rooms/$roomId"
      params={{ environmentId, roomId: summary.id }}
      data-room-sidebar-row=""
      className={cn(
        "mb-0.5 flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-sidebar-row-hover",
        active && "bg-sidebar-row-active",
      )}
    >
      <RoomAvatarStack members={summary.members} size={18} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-xs font-medium text-sidebar-foreground">
          {summary.title}
        </span>
        <span className="flex min-w-0 items-center gap-1 text-3xs text-sidebar-muted-foreground">
          <span className="truncate">{label}</span>
          {environmentLabel === undefined ? null : <RoomEnvironmentTag label={environmentLabel} />}
        </span>
      </span>
      <RoomActivityDot activity={activity} />
    </Link>
  );
}
