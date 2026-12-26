import { roomThreadKey } from "@t3tools/client-runtime/state/room-visuals";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { RoomId } from "@t3tools/contracts/rooms";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { useGT } from "gt-react";

import { roomByMemberThreadKeyAtom } from "../../state/rooms";

export function BackToRoomBanner({
  environmentId,
  threadId,
  roomOverride,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly roomOverride?: { environmentId: EnvironmentId; roomId: RoomId; title: string } | null;
}) {
  const gt = useGT();
  const storedRoom = useAtomValue(roomByMemberThreadKeyAtom).get(
    roomThreadKey(environmentId, threadId),
  );
  const room = roomOverride === undefined ? storedRoom : (roomOverride ?? undefined);
  if (room === undefined) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-1 z-50 flex justify-center">
      <Link
        to="/$environmentId/rooms/$roomId"
        params={{ environmentId: room.environmentId, roomId: room.roomId }}
        data-back-to-room=""
        className="pointer-events-auto inline-flex max-w-[min(80vw,28rem)] items-center gap-1.5 rounded-full border border-border bg-popover/95 px-3 py-1 text-xs text-popover-foreground shadow-sm backdrop-blur-sm"
      >
        <ArrowLeftIcon className="size-3 shrink-0" aria-hidden="true" />
        <span className="truncate">{gt`Back to room · ${{ room: room.title }}`}</span>
      </Link>
    </div>
  );
}
