import { roomRoleDisplay } from "@t3tools/client-runtime/state/room-visuals";
import { RoomAvatar } from "./RoomAvatar";
import { RoomComposer, type RoomComposerHandle } from "./RoomComposer";
import { RoomProjectPanel } from "./RoomProjectPanel";
import { RoomTimeline } from "./RoomTimeline";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useAtomValue } from "@effect/atom-react";
import { ROOM_MAX_MEMBERS, RoomRoleId, type RoomId } from "@t3tools/contracts/rooms";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  MessageCircleIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState } from "react";

import type { MessageResolver } from "../../i18n/messages";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useProjects } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  addRoomMember,
  createRoom,
  roomDetail,
  roomHistory,
  roomLifecycle,
  roomMemberAction,
  roomsList,
  roomRoles,
  updateRoomMemory,
} from "../../state/rooms";
import {
  mergeHistoryPages,
  preserveDisplacedHistory,
  roomHistoryPage,
  type RoomHistoryPage,
  roomStatusLabels,
  roomTurnCount,
} from "@t3tools/client-runtime/state/rooms";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { RolesSettings } from "./RolesSettingsPage";
import { RoomDeleteDialog } from "./RoomDeleteDialog";

function errorText(cause: unknown, resolve: MessageResolver): string {
  if (Cause.isCause(cause)) return formatEnvironmentQueryError(cause, resolve);
  return thrownErrorMessage(cause, resolve) ?? String(cause);
}

function commandFailure(value: unknown): { readonly cause: unknown } | null {
  return typeof value === "object" &&
    value !== null &&
    "_tag" in value &&
    value._tag === "Failure" &&
    "cause" in value
    ? { cause: value.cause }
    : null;
}

export function RoomsPage() {
  const gt = useGT();
  const primary = useAtomValue(primaryEnvironmentIdAtom);
  const { environments } = useEnvironments();
  const connected = environments.filter((entry) => entry.connection.phase === "connected");
  const [choice, setChoice] = useState<EnvironmentId | null>(null);
  const environmentId =
    connected.find((entry) => entry.environmentId === choice)?.environmentId ??
    connected.find((entry) => entry.environmentId === primary)?.environmentId ??
    connected[0]?.environmentId;
  if (!environmentId)
    return (
      <SidebarInset>
        <div className="p-4">{gt`Connect an environment to use agent rooms.`}</div>
      </SidebarInset>
    );
  return (
    <Rooms
      key={environmentId}
      environmentId={environmentId}
      environments={connected}
      onSelectEnvironment={setChoice}
    />
  );
}

function Rooms({
  environmentId,
  environments,
  onSelectEnvironment,
}: {
  readonly environmentId: EnvironmentId;
  readonly environments: ReturnType<typeof useEnvironments>["environments"];
  readonly onSelectEnvironment: (id: EnvironmentId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();

  const projectOptions = projects.filter(
    (project) => project.environmentId === environmentId && project.archivedAt == null,
  );
  const roomsQuery = useEnvironmentQuery(roomsList({ environmentId, input: {} }));
  const rolesQuery = useEnvironmentQuery(roomRoles({ environmentId, input: {} }));
  const [selectedRoomId, setSelectedRoomId] = useState<RoomId | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const selectedRoom =
    selectedRoomId === undefined ? (roomsQuery.data?.rooms[0]?.id ?? null) : selectedRoomId;
  const detailQuery = useEnvironmentQuery(
    selectedRoom === null ? null : roomDetail({ environmentId, input: { roomId: selectedRoom } }),
  );
  const create = useAtomCommand(createRoom, { label: "create room" });
  const composer = useRef<RoomComposerHandle>(null);
  const lifecycle = useAtomCommand(roomLifecycle, { label: "room lifecycle" });
  const addMemberCommand = useAtomCommand(addRoomMember, { label: "add room member" });
  const memberAction = useAtomCommand(roomMemberAction, { label: "room member action" });
  const memoryUpdate = useAtomCommand(updateRoomMemory, { label: "room memory" });
  const [title, setTitle] = useState("");
  const [objective, setObjective] = useState("");
  const [selectedProject, setProjectId] = useState("");
  const projectId =
    projectOptions.find((project) => project.id === selectedProject)?.id ??
    projectOptions[0]?.id ??
    "";
  const [selectedRoleIds, setSelectedRoleIds] = useState<ReadonlyArray<RoomRoleId>>([]);
  const [remoteEnvironmentId, setRemoteEnvironmentId] = useState("");
  const [remoteProjectId, setRemoteProjectId] = useState("");
  const [remoteRoleId, setRemoteRoleId] = useState("");
  const [draft, setMemoryDraft] = useState<{
    roomId: RoomId;
    content: string;
    expectedVersion: number;
  } | null>(null);
  const room = selectedRoom === null ? undefined : detailQuery.data;
  const memoryDraft = draft && draft.roomId === room?.id ? draft : null;
  const stale = memoryDraft !== null && memoryDraft.expectedVersion !== room?.memory.version;
  const history = useAtomCommand(roomHistory);
  const [historyState, setHistoryState] = useState<{
    readonly roomId: RoomId | null;
    readonly older: ReadonlyArray<RoomHistoryPage>;
    readonly loading: boolean;
    readonly requestId: number;
    readonly error: string | null;
  }>({ roomId: selectedRoom, older: [], loading: false, requestId: 0, error: null });
  const [previousRoom, setPreviousRoom] = useState<typeof room>(undefined);
  if (selectedRoom !== historyState.roomId) {
    setHistoryState((current) => ({
      roomId: selectedRoom,
      older: [],
      loading: false,
      requestId: current.requestId + 1,
      error: null,
    }));
    setPreviousRoom(undefined);
  } else if (room && room !== previousRoom) {
    setPreviousRoom(room);
    const preserved = preserveDisplacedHistory(
      previousRoom,
      room,
      historyState.older,
      historyState.loading,
    );
    if (preserved !== historyState.older) {
      setHistoryState((current) =>
        current.roomId === room.id ? { ...current, older: preserved } : current,
      );
    }
  }
  const older = historyState.roomId === selectedRoom ? historyState.older : [];
  const loadingHistory = historyState.roomId === selectedRoom ? historyState.loading : false;
  const displayedError =
    (historyState.roomId === selectedRoom ? historyState.error : null) ?? error;
  const historyPage = roomHistoryPage(room, older);
  const { messages } = historyPage;
  const remoteEnvironments = environments.filter(
    (environment) => environment.environmentId !== environmentId,
  );
  const remoteProjects = projects.filter(
    (project) => project.environmentId === remoteEnvironmentId && project.archivedAt == null,
  );
  const canCreate = useAtomValue(createRoom.permissionAtom(environmentId));
  const canControl = useAtomValue(roomLifecycle.permissionAtom(environmentId));
  const canOperate = canCreate && canControl;

  const selectRoom = (id: RoomId | null) => {
    setSelectedRoomId(id);
    setMemoryDraft(null);
    setHistoryState((current) => ({
      roomId: id,
      older: [],
      loading: false,
      requestId: current.requestId + 1,
      error: null,
    }));
    setPreviousRoom(undefined);
    setDeleteOpen(false);
  };
  const run = async (operation: () => Promise<unknown>) => {
    setError(null);
    try {
      const result = await operation();
      const failure = commandFailure(result);
      if (failure !== null) {
        setError(errorText(failure.cause, m));
        return;
      }
      roomsQuery.refresh();
    } catch (cause) {
      setError(errorText(cause, m));
    }
  };

  const submitRoom = () => {
    if (!title.trim() || selectedRoleIds.length === 0 || projectId === "") return;
    void run(async () => {
      const created = await create({
        environmentId,
        input: {
          projectId,
          title: title.trim(),
          objective,
          members: selectedRoleIds.map((roleId) => ({ roleId })),
          unmentionedPolicy: "last_speaker",
        },
      });
      if (created._tag !== "Success") throw new Error(errorText(created.cause, m));
      selectRoom(created.value.id);
      setTitle("");
      setObjective("");
      setSelectedRoleIds([]);
    });
  };

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      <div className="flex h-full min-h-0 flex-col pt-(--native-titlebar-height) md:flex-row">
        <aside className="flex max-h-40 shrink-0 flex-col border-b border-border md:max-h-none md:w-60 md:border-r md:border-b-0">
          <select
            className="m-2 border rounded-md bg-background p-2 text-sm"
            aria-label={gt`Environment`}
            value={environmentId}
            onChange={(event) => onSelectEnvironment(EnvironmentId.make(event.currentTarget.value))}
          >
            {environments.map((entry) => (
              <option key={entry.environmentId} value={entry.environmentId}>
                {entry.label}
              </option>
            ))}
          </select>
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <MessageCircleIcon className="size-4" />
              {gt`Rooms`}
            </div>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`New room`}
              onClick={() => selectRoom(null)}
            >
              <PlusIcon className="size-4" />
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {roomsQuery.data?.rooms.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`mb-1 flex w-full flex-col gap-1 rounded-md px-2 py-2 text-left hover:bg-accent ${
                  selectedRoom === entry.id ? "bg-accent" : ""
                }`}
                onClick={() => {
                  selectRoom(entry.id);
                  setMemoryDraft(null);
                }}
              >
                <span className="truncate text-sm font-medium">{entry.title}</span>
                <span className="text-xs text-muted-foreground">
                  {m(roomStatusLabels[entry.status])} · {roomTurnCount(entry)}
                </span>
              </button>
            ))}
            {roomsQuery.data?.rooms.length === 0 ? (
              <p className="px-2 py-4 text-xs text-muted-foreground">
                {gt`Create a room to give a team one objective.`}
              </p>
            ) : null}
          </div>
        </aside>

        <main className="scrollbar-gutter-both min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-4xl flex-col gap-5 p-4">
            {displayedError ? (
              <p role="alert" className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
                {displayedError}
              </p>
            ) : null}
            {!room ? (
              <div className="flex flex-col gap-4">
                <section className="mx-auto w-full max-w-2xl rounded-xl border border-border bg-card p-5 shadow-sm">
                  <h2 className="mb-5 text-lg font-semibold">{gt`Create a room`}</h2>
                  <div className="grid gap-3">
                    <label className="grid gap-1 text-xs">
                      {gt`Project`}
                      <select
                        className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                        value={projectId}
                        onChange={(event) => setProjectId(event.currentTarget.value)}
                      >
                        {projectOptions.map((project) => (
                          <option key={project.id} value={project.id}>
                            {project.isScratch ? gt`No project` : project.title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="grid gap-1 text-xs">
                      {gt`Title`}
                      <Input
                        size="sm"
                        value={title}
                        onChange={(event) => setTitle(event.currentTarget.value)}
                      />
                    </label>
                    <label className="grid gap-1 text-xs">
                      {gt`Objective`}
                      <Textarea
                        size="sm"
                        value={objective}
                        onChange={(event) => setObjective(event.currentTarget.value)}
                      />
                    </label>
                    <fieldset className="min-w-0">
                      <legend className="mb-2 text-xs font-medium">
                        {gt`Members`}
                        <span className="ml-2 text-muted-foreground tabular-nums">
                          {selectedRoleIds.length} / {ROOM_MAX_MEMBERS}
                        </span>
                      </legend>
                      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-2">
                        {(rolesQuery.data?.roles ?? []).map((role) => {
                          const selected = selectedRoleIds.includes(role.id);
                          const name = roomRoleDisplay(role, m).name;
                          return (
                            <button
                              key={role.id}
                              type="button"
                              aria-pressed={selected}
                              disabled={!selected && selectedRoleIds.length >= ROOM_MAX_MEMBERS}
                              className="flex min-w-0 items-center gap-3 rounded-xl border border-border p-3 text-left hover:bg-accent focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-pressed:border-primary/55 aria-pressed:bg-primary/5"
                              onClick={() =>
                                setSelectedRoleIds((current) =>
                                  selected
                                    ? current.filter((id) => id !== role.id)
                                    : [...current, role.id],
                                )
                              }
                            >
                              <RoomAvatar {...role} name={name} size={32} />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium">{name}</span>
                                <span className="block truncate text-xs text-muted-foreground">
                                  @{role.handle}
                                </span>
                              </span>
                              <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-input in-aria-pressed:border-primary in-aria-pressed:bg-primary in-aria-pressed:text-primary-foreground">
                                {selected ? <CheckIcon className="size-3" /> : null}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {rolesQuery.data?.roles.length === 0 ? (
                        <p className="text-xs text-muted-foreground">{gt`No roles yet.`}</p>
                      ) : null}
                    </fieldset>
                    <Button
                      size="sm"
                      disabled={
                        !canOperate || !projectId || !title.trim() || selectedRoleIds.length === 0
                      }
                      onClick={submitRoom}
                    >
                      {gt`Create room`}
                    </Button>
                  </div>
                </section>

                <RolesSettings
                  environmentId={environmentId}
                  onDeleted={(role) => {
                    setSelectedRoleIds((current) => current.filter((id) => id !== role.id));
                    rolesQuery.refresh();
                  }}
                />
              </div>
            ) : (
              <>
                <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
                  <div>
                    <h1 className="text-lg font-semibold wrap-anywhere">{room.title}</h1>
                    <p className="text-sm text-muted-foreground">{room.objective}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {m(roomStatusLabels[room.status])} · {roomTurnCount(room)} {gt`turns`} ·{" "}
                      {room.epoch} {gt`epoch`}
                      {room.pauseReason ? ` · ${room.pauseReason}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {canControl && room.status !== "stopping" && room.status !== "completed" && (
                      <>
                        {room.status === "active" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void run(() =>
                                lifecycle({
                                  environmentId,
                                  input: { roomId: room.id, action: "pause" },
                                }),
                              )
                            }
                          >
                            <PauseIcon className="size-4" />
                            {gt`Pause`}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void run(() =>
                                lifecycle({
                                  environmentId,
                                  input: { roomId: room.id, action: "resume" },
                                }),
                              )
                            }
                          >
                            <PlayIcon className="size-4" />
                            {gt`Resume`}
                          </Button>
                        )}
                      </>
                    )}{" "}
                    {canOperate && (
                      <Button
                        size="sm"
                        variant="ghost-destructive"
                        onClick={() => setDeleteOpen(true)}
                      >
                        <Trash2Icon className="size-4" />
                        {gt`Delete room`}
                      </Button>
                    )}
                  </div>
                </header>
                <RoomDeleteDialog
                  environmentId={environmentId}
                  roomId={room.id}
                  hasRemoteMembers={room.members.some(
                    (member) =>
                      member.environmentId !== undefined && member.environmentId !== environmentId,
                  )}
                  open={deleteOpen}
                  onOpenChange={setDeleteOpen}
                  onDeleted={() => {
                    const next =
                      roomsQuery.data?.rooms.find((entry) => entry.id !== room.id)?.id ?? null;
                    selectRoom(next);
                    roomsQuery.refresh();
                  }}
                />

                <section className="flex flex-wrap gap-2">
                  {room.members
                    .filter((m) => m.status !== "removed")
                    .map((member) => (
                      <div
                        key={member.id}
                        className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <RoomAvatar {...member.role} size={28} />
                          <div className="min-w-0">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="truncate font-medium">@{member.role.handle}</span>
                              <span className="text-muted-foreground">
                                {roomRoleDisplay(member.role, m).name}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-muted-foreground">
                                {member.environmentId === undefined
                                  ? gt`This machine`
                                  : (environments.find(
                                      (environment) =>
                                        environment.environmentId === member.environmentId,
                                    )?.label ?? member.environmentId)}
                              </span>
                              <span className="text-muted-foreground">
                                {m(roomStatusLabels[member.status])}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            className="underline"
                            to="/$environmentId/$threadId"
                            params={{
                              environmentId: member.environmentId ?? environmentId,
                              threadId: member.threadId,
                            }}
                          >
                            {gt`Open transcript`}
                          </Link>
                          {canOperate && member.status === "active" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                void run(() =>
                                  memberAction({
                                    environmentId,
                                    input: {
                                      roomId: room.id,
                                      memberId: member.id,
                                      action: "takeover",
                                    },
                                  }),
                                )
                              }
                            >{gt`Take over privately`}</Button>
                          )}
                          {canOperate && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                void run(() =>
                                  memberAction({
                                    environmentId,
                                    input: {
                                      roomId: room.id,
                                      memberId: member.id,
                                      action: "remove",
                                    },
                                  }),
                                )
                              }
                            >{gt`Remove`}</Button>
                          )}
                          <button
                            type="button"
                            disabled={!canOperate}
                            className="text-muted-foreground hover:text-foreground"
                            onClick={() =>
                              void run(() =>
                                memberAction({
                                  environmentId,
                                  input: {
                                    roomId: room.id,
                                    memberId: member.id,
                                    action: member.status === "muted" ? "unmute" : "mute",
                                  },
                                }),
                              )
                            }
                          >
                            {member.status === "muted" ? gt`Unmute` : gt`Mute`}
                          </button>
                        </div>
                      </div>
                    ))}
                </section>

                <section className="flex flex-col gap-2">
                  {(messages[0]?.sequence ?? 0) > 1 && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={loadingHistory}
                      onClick={() => {
                        if (loadingHistory) return;
                        const targetRoomId = room.id;
                        const requestId = historyState.requestId + 1;
                        setHistoryState((current) =>
                          current.roomId === targetRoomId
                            ? { ...current, loading: true, requestId, error: null }
                            : current,
                        );
                        void (async () => {
                          const result = await history({
                            environmentId,
                            input: { roomId: targetRoomId, beforeSequence: messages[0]!.sequence },
                          });
                          setHistoryState((current) => {
                            if (
                              current.roomId !== targetRoomId ||
                              current.requestId !== requestId
                            ) {
                              return current;
                            }
                            return {
                              ...current,
                              loading: false,
                              older:
                                result._tag === "Success"
                                  ? mergeHistoryPages(current.older, result.value)
                                  : current.older,
                              error: result._tag === "Success" ? null : errorText(result.cause, m),
                            };
                          });
                        })();
                      }}
                    >{gt`Load earlier messages`}</Button>
                  )}
                  {messages.length > 0 && (
                    <RoomTimeline
                      room={{ ...room, ...historyPage }}
                      onRetry={(text) => composer.current?.retry(text)}
                      onReply={(message) => composer.current?.reply(message)}
                      environmentId={environmentId}
                    />
                  )}
                  {room.messages.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {gt`Start with an objective and @mention the first member.`}
                    </p>
                  ) : null}
                </section>

                <RoomComposer
                  key={room.id}
                  ref={composer}
                  room={room}
                  environmentId={environmentId}
                />
                <section className="rounded-lg border border-border p-3">
                  <h2 className="mb-2 text-sm font-semibold">{gt`Shared memory`}</h2>
                  <Textarea
                    aria-label={gt`Shared memory`}
                    size="sm"
                    value={memoryDraft?.content ?? room.memory.content}
                    onChange={(event) =>
                      setMemoryDraft({
                        roomId: room.id,
                        content: event.currentTarget.value,
                        expectedVersion: memoryDraft?.expectedVersion ?? room.memory.version,
                      })
                    }
                  />
                  {stale && (
                    <div role="alert" className="mt-2 text-sm">
                      {gt`Shared memory changed. Copy your edits before reloading.`}{" "}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setMemoryDraft(null)}
                      >{gt`Reload`}</Button>
                    </div>
                  )}
                  <Button
                    className="mt-2"
                    disabled={!canOperate || stale || !memoryDraft}
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void run(async () => {
                        const result = await memoryUpdate({
                          environmentId,
                          input: {
                            roomId: room.id,
                            content: memoryDraft?.content ?? room.memory.content,
                            expectedVersion: memoryDraft?.expectedVersion ?? room.memory.version,
                          },
                        });
                        if (result._tag !== "Success") throw new Error(errorText(result.cause, m));
                        setMemoryDraft((current) => (current === memoryDraft ? null : current));
                      })
                    }
                  >
                    {gt`Save memory`}
                  </Button>
                </section>

                <section className="rounded-lg border border-border p-3">
                  <h2 className="mb-2 text-sm font-semibold">{gt`Add member`}</h2>
                  <div className="flex flex-wrap gap-2">
                    {(rolesQuery.data?.roles ?? [])
                      .filter(
                        (role) =>
                          !room.members.some(
                            (member) =>
                              member.role.handle === role.handle && member.status !== "removed",
                          ),
                      )
                      .map((role) => (
                        <Button
                          key={role.id}
                          disabled={!canOperate}
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void run(() =>
                              addMemberCommand({
                                environmentId,
                                input: { roomId: room.id, roleId: role.id },
                              }),
                            )
                          }
                        >
                          <PlusIcon className="size-3" />@{role.handle}
                        </Button>
                      ))}
                  </div>
                  {remoteEnvironments.length > 0 ? (
                    <div className="mt-4 grid gap-2 border-t border-border pt-4">
                      <h3 className="text-xs font-semibold">{gt`Add member on another machine`}</h3>
                      <div className="grid grid-cols-3 gap-2">
                        <select
                          aria-label={gt`Linked environment`}
                          className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                          value={remoteEnvironmentId}
                          onChange={(event) => {
                            setRemoteEnvironmentId(event.currentTarget.value);
                            setRemoteProjectId("");
                          }}
                        >
                          <option value="">{gt`Environment`}</option>
                          {remoteEnvironments.map((environment) => (
                            <option
                              key={environment.environmentId}
                              value={environment.environmentId}
                            >
                              {environment.label}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label={gt`Remote project`}
                          className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                          value={remoteProjectId}
                          onChange={(event) => setRemoteProjectId(event.currentTarget.value)}
                        >
                          <option value="">{gt`Project`}</option>
                          {remoteProjects.map((project) => (
                            <option key={project.id} value={project.id}>
                              {project.isScratch ? gt`No project` : project.title}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label={gt`Member role`}
                          className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                          value={remoteRoleId}
                          onChange={(event) => setRemoteRoleId(event.currentTarget.value)}
                        >
                          <option value="">{gt`Role`}</option>
                          {(rolesQuery.data?.roles ?? []).map((role) => (
                            <option key={role.id} value={role.id}>
                              @{role.handle}
                            </option>
                          ))}
                        </select>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          !canOperate ||
                          remoteEnvironmentId === "" ||
                          remoteProjectId === "" ||
                          remoteRoleId === ""
                        }
                        onClick={() =>
                          void run(async () => {
                            const result = await addMemberCommand({
                              environmentId,
                              input: {
                                roomId: room.id,
                                roleId: RoomRoleId.make(remoteRoleId),
                                environmentId: EnvironmentId.make(remoteEnvironmentId),
                                projectId: remoteProjectId,
                              },
                            });
                            if (result._tag !== "Success")
                              throw new Error(errorText(result.cause, m));
                            setRemoteProjectId("");
                            setRemoteRoleId("");
                          })
                        }
                      >
                        {gt`Add remote member`}
                      </Button>
                    </div>
                  ) : null}
                </section>
              </>
            )}
          </div>
        </main>
        {room ? <RoomProjectPanel inline room={room} environmentId={environmentId} /> : null}
      </div>
    </SidebarInset>
  );
}
