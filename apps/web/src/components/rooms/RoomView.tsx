import type { ThreadListStatusInput } from "@t3tools/client-runtime/state/thread-status";
import {
  roomRoleDisplay,
  roomMemberActivity,
  roomThreadKey,
} from "@t3tools/client-runtime/state/room-visuals";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, Room, RoomId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";

import { observeResize } from "../../lib/observeResize";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { roomDetail, threadStatusByKeyAtom } from "../../state/rooms";
import { SidebarInset } from "../ui/sidebar";
import { RoomProjectPanel } from "./RoomProjectPanel";
import { RoomComposer, type RoomComposerHandle } from "./RoomComposer";
import { RoomDeleteDialog } from "./RoomDeleteDialog";
import { RoomHeader } from "./RoomHeader";
import { RoomMemoryDialog } from "./RoomMemoryDialog";
import { RoomSettingsDialog } from "./RoomSettingsDialog";
import { RoomTimeline } from "./RoomTimeline";

function nearBottom(element: HTMLElement) {
  return element.scrollHeight - element.scrollTop - element.clientHeight < 48;
}

export interface RoomViewProps {
  readonly environmentId: EnvironmentId;
  readonly roomId: RoomId;
  /** Test/embed seam: skip the room subscription. */
  readonly roomOverride?: Room | undefined;
  /** Test/embed seam: skip the live thread-status map. */
  readonly statusesOverride?: ReadonlyMap<string, ThreadListStatusInput> | undefined;
  readonly onOpenMemory?: (() => void) | undefined;
  readonly onAddMember?: (() => void) | undefined;
  readonly onOpenSettings?: (() => void) | undefined;
  readonly onStop?: (() => void) | undefined;
}

export function RoomView({
  environmentId,
  roomId,
  roomOverride,
  statusesOverride,
  onOpenMemory,
  onAddMember,
  onOpenSettings,
  onStop,
}: RoomViewProps) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const detail = useEnvironmentQuery(
    roomOverride === undefined ? roomDetail({ environmentId, input: { roomId } }) : null,
  );
  const source = roomOverride ?? detail.data;
  const room = source
    ? {
        ...source,
        members: source.members.map((member) => {
          const display = roomRoleDisplay(member.role, m);
          return {
            ...member,
            role: {
              ...member.role,
              name: display.name,
              description: display.description ?? member.role.description,
            },
          };
        }),
      }
    : undefined;
  const storedStatuses = useAtomValue(threadStatusByKeyAtom);
  const statuses = statusesOverride ?? storedStatuses;
  const { environments } = useEnvironments();
  const environmentLabels = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const memberActivities = new Map(
    (room?.members ?? []).map((member) => [
      member.id,
      roomMemberActivity(
        member,
        statuses.get(roomThreadKey(member.environmentId ?? environmentId, member.threadId)),
      ),
    ]),
  );

  const composer = useRef<RoomComposerHandle>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const togglingWork = useRef(false);
  const loadedRoomId = room?.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Follow streamed rows in the scroll container until the reader scrolls up.
  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element?.firstElementChild || !loadedRoomId) return;
    follow.current = true;
    togglingWork.current = false;
    return observeResize(element.firstElementChild, () => {
      if (togglingWork.current) {
        togglingWork.current = false;
        follow.current = nearBottom(element);
      } else if (follow.current) {
        element.scrollTop = element.scrollHeight;
      }
    });
  }, [loadedRoomId]);

  if (room === undefined) {
    return (
      <SidebarInset className="h-dvh min-h-0 overflow-hidden">
        <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">
          {detail.error ?? gt`Loading room…`}
        </div>
      </SidebarInset>
    );
  }

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <div className="flex h-full min-h-0 pt-(--native-titlebar-height)">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <RoomHeader
            room={room}
            environmentId={environmentId}
            statuses={statuses}
            environmentLabels={environmentLabels}
            onOpenMemory={onOpenMemory ?? (() => setMemoryOpen(true))}
            onAddMember={onAddMember ?? (() => setSettingsOpen(true))}
            onOpenSettings={onOpenSettings ?? (() => setSettingsOpen(true))}
            onDelete={() => setDeleteOpen(true)}
          />
          <div
            ref={scroll}
            onClickCapture={({ target }) => {
              if (
                target instanceof Element &&
                target.closest("[data-room-work], [data-room-reasoning]")
              ) {
                togglingWork.current = true;
              }
            }}
            onScroll={({ currentTarget }) => {
              follow.current = nearBottom(currentTarget);
            }}
            className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto"
          >
            <div className="mx-auto flex w-full max-w-[860px] flex-col gap-4 px-4 py-5">
              <RoomTimeline
                room={room}
                environmentId={environmentId}
                onReply={(message) => composer.current?.reply(message)}
              />
            </div>
          </div>
          <div className="shrink-0 border-t border-border p-3">
            <div className="mx-auto w-full max-w-[860px]">
              <RoomComposer
                key={room.id}
                ref={composer}
                onStop={onStop}
                environmentId={environmentId}
                room={room}
              />
            </div>
          </div>
        </div>
        <RoomProjectPanel inline room={room} environmentId={environmentId} />
      </div>
      <RoomMemoryDialog
        environmentId={environmentId}
        room={room}
        open={memoryOpen}
        onOpenChange={setMemoryOpen}
      />
      <RoomSettingsDialog
        environmentId={environmentId}
        room={room}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        statuses={memberActivities}
        onDelete={() => {
          setSettingsOpen(false);
          setDeleteOpen(true);
        }}
      />
      <RoomDeleteDialog
        environmentId={environmentId}
        roomId={room.id}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={() => void navigate({ to: "/rooms" })}
      />
    </SidebarInset>
  );
}
