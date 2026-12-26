import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Room, RoomMessage } from "@t3tools/contracts/rooms";
import { roomTimeline } from "@t3tools/client-runtime/state/rooms";
import { useGT } from "gt-react";

import { RoomAvatar } from "./RoomAvatar";
import { RoomMessageRow } from "./RoomMessageRow";

export function RoomTimeline({
  room,
  environmentId,
  onReply,
  onRetry,
}: {
  readonly room: Room;
  readonly onRetry?: ((text: string) => void) | undefined;
  readonly onReply: (message: RoomMessage) => void;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const coordinator = room.members.find((member) => member.id === room.coordinatorId);
  if (room.messages.length === 0) {
    const recipient =
      room.unmentionedPolicy === "member"
        ? room.members.find(
            (member) => member.id === room.defaultMemberId && member.status === "active",
          )
        : room.unmentionedPolicy === "last_speaker"
          ? coordinator
          : undefined;
    return (
      <div
        className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-10 text-center"
        data-room-empty=""
      >
        {recipient && (
          <>
            <RoomAvatar {...recipient.role} size={52} />
            <p className="text-sm font-semibold">{recipient.role.name}</p>
          </>
        )}
        {room.objective && <p className="text-sm font-medium">{room.objective}</p>}
        <p className="text-xs text-muted-foreground">
          {recipient ? recipient.role.description : gt`Start by @mentioning a member to wake them.`}
        </p>
      </div>
    );
  }
  const rows = roomTimeline(room);
  return (
    <div className="flex flex-col gap-5" data-room-timeline="">
      {rows.map((row) => (
        <RoomMessageRow
          onReply={onReply}
          onRetry={onRetry}
          key={row.id}
          row={row}
          room={room}
          environmentId={environmentId}
        />
      ))}
    </div>
  );
}
