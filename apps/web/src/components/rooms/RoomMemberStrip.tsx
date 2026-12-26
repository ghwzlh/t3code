import type { ThreadListStatusInput } from "@t3tools/client-runtime/state/thread-status";
import { roomMemberActivity, roomThreadKey } from "@t3tools/client-runtime/state/room-visuals";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Room } from "@t3tools/contracts/rooms";
import { Link } from "@tanstack/react-router";
import { memberRun, roomDeliveryLabel } from "@t3tools/client-runtime/state/rooms";
import { useGT, useMessages } from "gt-react";

import { RoomActivityDot, RoomAvatar, RoomEnvironmentTag } from "./RoomAvatar";

export function RoomMemberStrip({
  room,
  environmentId,
  statuses,
  environmentLabels,
}: {
  readonly room: Room;
  readonly environmentId: EnvironmentId;
  readonly statuses: ReadonlyMap<string, ThreadListStatusInput>;
  readonly environmentLabels?: ReadonlyMap<EnvironmentId, string> | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const members = room.members.filter((member) => member.status !== "removed");
  return (
    <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {members.map((member) => {
        const memberEnvironment = member.environmentId ?? environmentId;
        const activity = roomMemberActivity(
          member,
          statuses.get(roomThreadKey(memberEnvironment, member.threadId)),
        );
        const pending = room.tasks?.find((task) => task.memberId === member.id)?.pending ?? 0;
        return (
          <Link
            key={member.id}
            to="/$environmentId/$threadId"
            params={{ environmentId: memberEnvironment, threadId: member.threadId }}
            data-room-member-pill={member.id}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-border bg-background px-1.5 text-xs text-foreground hover:bg-accent"
          >
            <RoomAvatar
              name={member.role.name}
              handle={member.role.handle}
              avatar={member.role.avatar}
              accentColor={member.role.accentColor}
              providerInstanceId={member.role.providerInstanceId}
              size={16}
            />
            <span className="max-w-28 truncate">{member.role.name}</span>
            {member.id === room.coordinatorId && (
              <span className="text-3xs text-muted-foreground">{gt`Coordinator`}</span>
            )}
            {member.environmentId === undefined ? null : (
              <RoomEnvironmentTag
                label={environmentLabels?.get(member.environmentId) ?? member.environmentId}
              />
            )}
            {pending > 0 ? (
              <span className="rounded-full bg-muted px-1 text-3xs tabular-nums text-muted-foreground">
                {pending}
              </span>
            ) : null}
            {room.runs && (
              <span className="text-3xs text-muted-foreground">
                {roomDeliveryLabel(memberRun(room, member.id)?.status, m)}
              </span>
            )}
            <RoomActivityDot activity={activity} />
            <span className="sr-only">{gt`Open member transcript`}</span>
          </Link>
        );
      })}
    </div>
  );
}
