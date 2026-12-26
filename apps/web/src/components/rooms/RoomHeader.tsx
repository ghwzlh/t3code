import { roomStorageLabels } from "@t3tools/client-runtime/state/rooms";
import type { ThreadListStatusInput } from "@t3tools/client-runtime/state/thread-status";
import { roomStatusLabels, roomTurnCount } from "@t3tools/client-runtime/state/rooms";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Room } from "@t3tools/contracts/rooms";
import { FileTextIcon, PlusIcon, SettingsIcon, Trash2Icon } from "lucide-react";
import { useGT, useMessages } from "gt-react";

import { Button } from "../ui/button";
import { RoomAvatarStack, type RoomAvatarMember } from "./RoomAvatar";
import { RoomMemberStrip } from "./RoomMemberStrip";

export function RoomHeader({
  room,
  environmentId,
  statuses,
  environmentLabels,
  onOpenMemory,
  onAddMember,
  onOpenSettings,
  onDelete,
}: {
  readonly room: Room;
  readonly environmentId: EnvironmentId;
  readonly statuses: ReadonlyMap<string, ThreadListStatusInput>;
  readonly environmentLabels?: ReadonlyMap<EnvironmentId, string> | undefined;
  readonly onOpenMemory?: (() => void) | undefined;
  readonly onAddMember?: (() => void) | undefined;
  readonly onOpenSettings?: (() => void) | undefined;
  readonly onDelete?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const avatarMembers = room.members
    .filter((member) => member.status !== "removed")
    .map((member): RoomAvatarMember => ({
      id: member.id,
      name: member.role.name,
      handle: member.role.handle,
      avatar: member.role.avatar,
      accentColor: member.role.accentColor,
      providerInstanceId: member.role.providerInstanceId,
      status: member.status,
    }));
  return (
    <header className="shrink-0 border-b border-border bg-background px-4 pt-3 pb-2">
      <div className="mx-auto flex w-full max-w-[860px] flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <RoomAvatarStack members={avatarMembers} size={24} />
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1">
            <h1 className="min-w-0 truncate text-sm font-semibold">{room.title}</h1>
            <span className="text-xs text-muted-foreground">
              {room.status === "active"
                ? room.hasWork
                  ? gt`Working`
                  : gt`Idle`
                : m(roomStatusLabels[room.status])}{" "}
              · {roomTurnCount(room)} {gt`turns`}
            </span>
            {room.pauseReason === undefined ? null : (
              <span className="truncate text-xs text-effort">{room.pauseReason}</span>
            )}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Button size="sm" variant="ghost" aria-label={gt`Shared memory`} onClick={onOpenMemory}>
              <FileTextIcon className="size-4" />
              {room.memory.version > 0 ? (
                <span className="text-3xs tabular-nums">v{room.memory.version}</span>
              ) : null}
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Add member`}
              onClick={onAddMember}
            >
              <PlusIcon className="size-4" />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Room settings`}
              onClick={onOpenSettings}
            >
              <SettingsIcon className="size-4" />
            </Button>
            {onDelete === undefined ? null : (
              <Button
                size="icon-sm"
                variant="ghost-destructive"
                aria-label={gt`Delete room`}
                title={gt`Delete room`}
                onClick={onDelete}
              >
                <Trash2Icon className="size-4" />
              </Button>
            )}
          </div>
        </div>
        {room.storageWarning && (
          <p role="status" className="text-xs text-warning">
            {m(roomStorageLabels.warning)}
          </p>
        )}
        <RoomMemberStrip
          room={room}
          environmentId={environmentId}
          statuses={statuses}
          environmentLabels={environmentLabels}
        />
      </div>
    </header>
  );
}
