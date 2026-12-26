import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { roomCoordinationLabels } from "@t3tools/client-runtime/state/rooms";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  Room,
  RoomMemberAction,
  RoomMemberId,
  RoomRoleId,
  RoomUpdateInput,
} from "@t3tools/contracts/rooms";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useEnvironments } from "../../state/environments";
import { useProjects } from "../../state/entities";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { addRoomMember, roomMemberAction, roomRoles, updateRoom } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { RoomMemberCard } from "./RoomMemberCard";
import {
  roomRoleDisplay,
  type RoomMemberActivity,
} from "@t3tools/client-runtime/state/room-visuals";

export function RoomSettingsDialog({
  environmentId,
  room,
  open,
  onOpenChange,
  statuses,
  onUpdate,
  onMemberAction,
  onAddMember,
  canManage: canManageOverride,
  onDelete,
}: {
  readonly environmentId: EnvironmentId;
  readonly room: Room;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly statuses?: ReadonlyMap<string, RoomMemberActivity> | undefined;
  readonly onUpdate?: ((input: RoomUpdateInput) => void | Promise<void>) | undefined;
  readonly onMemberAction?:
    | ((input: { memberId: RoomMemberId; action: RoomMemberAction }) => void | Promise<void>)
    | undefined;
  readonly onAddMember?:
    | ((input: {
        roleId: RoomRoleId;
        environmentId?: EnvironmentId;
        projectId?: string;
      }) => void | Promise<void>)
    | undefined;
  readonly canManage?: boolean | undefined;
  readonly onDelete?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const update = useAtomCommand(updateRoom);
  const memberAction = useAtomCommand(roomMemberAction);
  const addMember = useAtomCommand(addRoomMember);
  const updatePermission = useAtomValue(updateRoom.permissionAtom(environmentId));
  const memberPermission = useAtomValue(roomMemberAction.permissionAtom(environmentId));
  const addPermission = useAtomValue(addRoomMember.permissionAtom(environmentId));
  const canManage = canManageOverride ?? (updatePermission && memberPermission && addPermission);
  const rolesQuery = useEnvironmentQuery(roomRoles({ environmentId, input: {} }));
  const projects = useProjects();
  const { environments } = useEnvironments();

  const [title, setTitle] = useState(room.title);
  const [objective, setObjective] = useState(room.objective);
  const [maxTurns, setMaxTurns] = useState(room.maxTurns ? String(room.maxTurns) : "");
  const [maxDepth, setMaxDepth] = useState(String(room.maxDepth));
  const [chosenCoordinator, setCoordinator] = useState<RoomMemberId | "">();
  const coordinator = chosenCoordinator ?? room.coordinatorId ?? "";
  const [policy, setPolicy] = useState<Room["unmentionedPolicy"]>(room.unmentionedPolicy);
  const [defaultMemberId, setDefaultMemberId] = useState<RoomMemberId | "">(
    room.defaultMemberId ?? "",
  );
  const [saving, setSaving] = useState(false);
  const [confirmObjectiveReset, setConfirmObjectiveReset] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localRoleId, setLocalRoleId] = useState("");
  const [remoteEnvironmentId, setRemoteEnvironmentId] = useState<EnvironmentId | "">("");
  const [remoteProjectId, setRemoteProjectId] = useState("");
  const [remoteRoleId, setRemoteRoleId] = useState("");

  const roles = rolesQuery.data?.roles ?? [];
  const activeMembers = room.members.filter((member) => member.status !== "removed");
  const hasRemoteMembers = room.members.some(
    (member) => member.environmentId !== undefined && member.environmentId !== environmentId,
  );
  const objectiveClearsScheduled =
    objective !== room.objective && (room.scheduled?.length ?? 0) > 0;
  const remoteEnvironments = environments.filter(
    (environment) =>
      environment.environmentId !== environmentId && environment.connection.phase === "connected",
  );
  const remoteProjects = projects.filter(
    (project) => project.environmentId === remoteEnvironmentId && project.archivedAt == null,
  );

  const save = async () => {
    if (!canManage || saving) return;
    if (objectiveClearsScheduled && !confirmObjectiveReset) {
      setConfirmObjectiveReset(true);
      return;
    }
    const input: RoomUpdateInput = {
      roomId: room.id,
      ...(title !== room.title ? { title } : {}),
      ...(objective !== room.objective ? { objective } : {}),
      ...(Number.isInteger(Number(maxTurns)) &&
      Number(maxTurns) >= 0 &&
      Number(maxTurns) !== room.maxTurns
        ? { maxTurns: Number(maxTurns) }
        : {}),
      ...(Number.isInteger(Number(maxDepth)) &&
      Number(maxDepth) > 0 &&
      Number(maxDepth) !== room.maxDepth
        ? { maxDepth: Number(maxDepth) }
        : {}),
      ...((coordinator || null) !== (room.coordinatorId ?? null)
        ? { coordinatorId: coordinator || null }
        : {}),
      ...(policy !== room.unmentionedPolicy ? { unmentionedPolicy: policy } : {}),
      ...((defaultMemberId || null) !== (room.defaultMemberId ?? null)
        ? { defaultMemberId: defaultMemberId === "" ? null : defaultMemberId }
        : {}),
    };
    setSaving(true);
    setError(null);
    if (onUpdate !== undefined) {
      try {
        await onUpdate(input);
        onOpenChange(false);
      } catch (cause) {
        setError(thrownErrorMessage(cause, m) ?? String(cause));
      }
      setSaving(false);
      return;
    }
    const result = await update({ environmentId, input });
    if (result._tag === "Success") {
      onOpenChange(false);
    } else {
      setError(formatEnvironmentQueryError(result.cause, m));
    }
    setSaving(false);
  };

  const act = async (memberId: RoomMemberId, action: RoomMemberAction) => {
    if (!canManage) return;
    if (onMemberAction !== undefined) {
      await onMemberAction({ memberId, action });
      return;
    }
    const result = await memberAction({
      environmentId,
      input: { roomId: room.id, memberId, action },
    });
    if (result._tag !== "Success") setError(formatEnvironmentQueryError(result.cause, m));
  };

  const add = async (input: {
    roleId: RoomRoleId;
    environmentId?: EnvironmentId;
    projectId?: string;
  }) => {
    if (!canManage) return;
    if (onAddMember !== undefined) {
      await onAddMember(input);
      return;
    }
    const result = await addMember({ environmentId, input: { roomId: room.id, ...input } });
    if (result._tag !== "Success") setError(formatEnvironmentQueryError(result.cause, m));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{gt`Room settings`}</DialogTitle>
          <DialogDescription>{gt`Objective, budget, members, and shared defaults.`}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="max-h-[70vh] overflow-y-auto">
          <section className="grid gap-2">
            <label className="grid gap-1 text-xs">
              {gt`Room title`}
              <Input
                aria-label={gt`Room title`}
                size="sm"
                value={title}
                onChange={(event) => setTitle(event.currentTarget.value)}
              />
            </label>
            <label className="grid gap-1 text-xs">
              {gt`Objective`}
              <Textarea
                aria-label={gt`Objective`}
                size="sm"
                value={objective}
                onChange={(event) => {
                  setObjective(event.currentTarget.value);
                  setConfirmObjectiveReset(false);
                }}
              />
            </label>
            {objectiveClearsScheduled ? (
              <p role="alert" className="rounded-md bg-destructive/10 p-2 text-xs text-destructive">
                {gt`Changing the objective starts a new room epoch and clears scheduled messages.`}
              </p>
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1 text-xs">
                {gt`Max turns`}
                <Input
                  aria-label={gt`Max turns`}
                  size="sm"
                  inputMode="numeric"
                  placeholder="∞"
                  value={maxTurns}
                  onChange={(event) => setMaxTurns(event.currentTarget.value)}
                />
              </label>
              <label className="grid gap-1 text-xs">
                {gt`Max depth`}
                <Input
                  aria-label={gt`Max depth`}
                  size="sm"
                  inputMode="numeric"
                  value={maxDepth}
                  onChange={(event) => setMaxDepth(event.currentTarget.value)}
                />
              </label>
            </div>
            <label className="grid gap-1 text-xs">
              {m(roomCoordinationLabels.coordinator)}
              <select
                className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                value={coordinator}
                onChange={(event) => setCoordinator(event.currentTarget.value as RoomMemberId | "")}
              >
                <option value="">{m(roomCoordinationLabels.free)}</option>
                {activeMembers
                  .filter((member) => member.status === "active")
                  .map((member) => (
                    <option key={member.id} value={member.id}>
                      @{member.role.handle}
                    </option>
                  ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs">
              {gt`Unmentioned messages`}
              <select
                className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                value={policy}
                onChange={(event) =>
                  setPolicy(event.currentTarget.value as Room["unmentionedPolicy"])
                }
              >
                <option value="none">{gt`Nobody`}</option>
                <option value="last_speaker">
                  {coordinator ? m(roomCoordinationLabels.coordinator) : gt`Last speaker`}
                </option>
                <option value="all">{gt`Everyone`}</option>
                <option value="member">{gt`A default member`}</option>
              </select>
            </label>
            {policy === "member" ? (
              <label className="grid gap-1 text-xs">
                {gt`Default member`}
                <select
                  className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                  value={defaultMemberId}
                  onChange={(event) =>
                    setDefaultMemberId(event.currentTarget.value as RoomMemberId | "")
                  }
                >
                  <option value="">{gt`Choose a member`}</option>
                  {activeMembers.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.role.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </section>

          <section className="grid gap-2">
            <h3 className="text-sm font-semibold">{gt`Members`}</h3>
            {room.members
              .filter((member) => member.status !== "removed")
              .map((member) => (
                <RoomMemberCard
                  key={member.id}
                  member={member}
                  activity={
                    statuses?.get(member.id) ?? (member.status === "muted" ? "muted" : "idle")
                  }
                  environmentLabel={
                    member.environmentId === undefined
                      ? undefined
                      : environments.find(
                          (environment) => environment.environmentId === member.environmentId,
                        )?.label
                  }
                  disabled={!canManage}
                  onAction={(action) => void act(member.id, action)}
                  onOpenThread={() => {
                    onOpenChange(false);
                    void navigate({
                      to: "/$environmentId/$threadId",
                      params: {
                        environmentId: member.environmentId ?? environmentId,
                        threadId: member.threadId,
                      },
                    });
                  }}
                />
              ))}
          </section>

          <section className="grid gap-2">
            <h3 className="text-sm font-semibold">{gt`Add member`}</h3>
            <div className="flex gap-2">
              <select
                aria-label={gt`Role`}
                className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
                value={localRoleId}
                onChange={(event) => setLocalRoleId(event.currentTarget.value)}
              >
                <option value="">{gt`Choose a role`}</option>
                {roles
                  .filter(
                    (role) =>
                      !room.members.some(
                        (member) =>
                          member.status !== "removed" && member.role.handle === role.handle,
                      ),
                  )
                  .map((role) => (
                    <option key={role.id} value={role.id}>
                      @{role.handle} · {roomRoleDisplay(role, m).name}
                    </option>
                  ))}
              </select>
              <Button
                size="sm"
                variant="outline"
                disabled={!canManage || localRoleId === ""}
                onClick={() => void add({ roleId: localRoleId as RoomRoleId })}
              >
                {gt`Add`}
              </Button>
            </div>
            {remoteEnvironments.length === 0 ? null : (
              <div className="grid gap-2 rounded-lg border border-border p-2">
                <span className="text-xs font-medium">{gt`Add member on another machine`}</span>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    aria-label={gt`Linked environment`}
                    className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                    value={remoteEnvironmentId}
                    onChange={(event) => {
                      setRemoteEnvironmentId(event.currentTarget.value as EnvironmentId | "");
                      setRemoteProjectId("");
                    }}
                  >
                    <option value="">{gt`Environment`}</option>
                    {remoteEnvironments.map((environment) => (
                      <option key={environment.environmentId} value={environment.environmentId}>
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
                        {project.title}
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
                    {roles.map((role) => (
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
                    !canManage ||
                    remoteEnvironmentId === "" ||
                    remoteProjectId === "" ||
                    remoteRoleId === ""
                  }
                  onClick={() =>
                    void add({
                      roleId: remoteRoleId as RoomRoleId,
                      environmentId: remoteEnvironmentId as EnvironmentId,
                      projectId: remoteProjectId,
                    })
                  }
                >
                  {gt`Add remote member`}
                </Button>
              </div>
            )}
            <Link to="/settings/roles" className="text-xs underline">
              {gt`Manage roles`}
            </Link>
          </section>
          {onDelete === undefined ? null : (
            <section className="grid gap-2 rounded-lg border border-destructive/30 p-2">
              <h3 className="text-sm font-semibold">{gt`Delete room`}</h3>
              <p className="text-xs text-muted-foreground">
                {hasRemoteMembers
                  ? gt`This permanently deletes the room, its messages, and its local member threads. Remote member threads are disconnected and interrupted, not deleted. This cannot be undone.`
                  : gt`This permanently deletes the room, its messages, and its member threads. This cannot be undone.`}
              </p>
              <div>
                <Button
                  size="sm"
                  variant="destructive-outline"
                  disabled={!canManage || saving}
                  onClick={onDelete}
                >
                  {gt`Delete room`}
                </Button>
              </div>
            </section>
          )}
          {error === null ? null : (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>
            {gt`Cancel`}
          </Button>
          <Button size="sm" disabled={!canManage || saving} onClick={() => void save()}>
            {saving
              ? gt`Saving…`
              : objectiveClearsScheduled && confirmObjectiveReset
                ? gt`Confirm & save`
                : gt`Save settings`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
