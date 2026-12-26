import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RoomCreateInput, RoomId, RoomRoleId } from "@t3tools/contracts/rooms";
import { roomRoleDisplay } from "@t3tools/client-runtime/state/room-visuals";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useProjects } from "../../state/entities";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { createRoom, roomRoles } from "../../state/rooms";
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
import { RoomAvatar } from "./RoomAvatar";

export function CreateRoomDialog({
  environmentId,
  open,
  onOpenChange,
  initialRole,
  roles: rolesOverride,
  projects: projectsOverride,
  onCreate,
  onCreated,
  canCreate: canCreateOverride,
}: {
  readonly environmentId: EnvironmentId;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly initialRole?: { readonly id: RoomRoleId; readonly name: string };
  readonly roles?: ReadonlyArray<{
    id: RoomRoleId;
    name: string;
    handle: string;
    avatar?: number | undefined;
    accentColor: string;
    providerInstanceId: ProviderInstanceId;
  }>;
  readonly projects?: ReadonlyArray<{ id: string; title: string }>;
  readonly onCreate?: ((input: RoomCreateInput) => void | Promise<void>) | undefined;
  readonly onCreated?: ((room: { id: RoomId }) => void) | undefined;
  readonly canCreate?: boolean | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const create = useAtomCommand(createRoom);
  const permission = useAtomValue(createRoom.permissionAtom(environmentId));
  const canCreate = canCreateOverride ?? (onCreate !== undefined || permission);
  const rolesQuery = useEnvironmentQuery(
    rolesOverride === undefined ? roomRoles({ environmentId, input: {} }) : null,
  );
  const allProjects = useProjects();
  const roles = rolesOverride ?? rolesQuery.data?.roles ?? [];
  const projects =
    projectsOverride ??
    allProjects
      .filter((project) => project.environmentId === environmentId && project.archivedAt == null)
      .map((project) => ({ id: project.id, title: project.title }));
  const [title, setTitle] = useState(initialRole?.name ?? "");
  const [objective, setObjective] = useState("");
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [roleIds, setRoleIds] = useState<ReadonlyArray<RoomRoleId>>(
    initialRole ? [initialRole.id] : [],
  );
  const [maxTurns, setMaxTurns] = useState("");
  const [maxDepth, setMaxDepth] = useState("12");
  const [selection, setSelection] = useState<string>();
  const handles = roleIds
    .map((id) => roles.find((role) => role.id === id)?.handle)
    .filter((handle) => handle !== undefined);
  const coordinator =
    selection === "" || (selection && handles.includes(selection))
      ? selection
      : handles.includes("lead")
        ? "lead"
        : handles[0];
  const [selectedPolicy, setPolicy] = useState<RoomCreateInput["unmentionedPolicy"]>();
  const singleRole = initialRole && roleIds.length === 1 && roleIds[0] === initialRole.id;
  const policy = selectedPolicy ?? (singleRole ? "member" : "last_speaker");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedProjectId =
    projects.find((project) => project.id === projectId)?.id ?? projects[0]?.id ?? "";
  const disabled =
    !canCreate || saving || title.trim() === "" || roleIds.length === 0 || selectedProjectId === "";

  const submit = async () => {
    if (disabled) return;
    const turns = Number(maxTurns);
    const depth = Number(maxDepth);
    const input: RoomCreateInput = {
      projectId: selectedProjectId,
      title: title.trim(),
      objective,
      ...(roleIds.length > 1 ? { coordinatorHandle: coordinator || null } : {}),
      members: roleIds.map((roleId) => ({ roleId })),
      ...(Number.isInteger(turns) && turns > 0 ? { maxTurns: turns } : {}),
      ...(Number.isInteger(depth) && depth > 0 ? { maxDepth: depth } : {}),
      unmentionedPolicy: policy,
    };
    setSaving(true);
    setError(null);
    if (onCreate !== undefined) {
      try {
        await onCreate(input);
        onOpenChange(false);
      } catch (cause) {
        setError(thrownErrorMessage(cause, m) ?? String(cause));
      }
      setSaving(false);
      return;
    }
    const result = await create({ environmentId, input });
    if (result._tag === "Success") {
      onCreated?.(result.value);
      onOpenChange(false);
    } else {
      setError(formatEnvironmentQueryError(result.cause, m));
    }
    setSaving(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{gt`New room`}</DialogTitle>
          <DialogDescription>
            {gt`Pick a project and the roles that work on it together.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-2">
            <label className="grid gap-1 text-xs">
              {gt`Project`}
              <select
                aria-label={gt`Project`}
                className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                value={selectedProjectId}
                onChange={(event) => setProjectId(event.currentTarget.value)}
              >
                {projects.length === 0 ? <option value="">{gt`No projects`}</option> : null}
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.title}
                  </option>
                ))}
              </select>
            </label>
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
                onChange={(event) => setObjective(event.currentTarget.value)}
              />
            </label>
          </div>

          <div className="mt-4 grid gap-2">
            <span className="text-xs font-medium">{gt`Roles`}</span>
            <div className="flex flex-wrap gap-1">
              {roles.map((role) => {
                const selected = roleIds.includes(role.id);
                const display = roomRoleDisplay(role, m);
                return (
                  <Button
                    key={role.id}
                    type="button"
                    size="sm"
                    variant={selected ? "secondary" : "outline"}
                    aria-pressed={selected}
                    onClick={() =>
                      setRoleIds((current) =>
                        current.includes(role.id)
                          ? current.filter((id) => id !== role.id)
                          : [...current, role.id],
                      )
                    }
                  >
                    <RoomAvatar
                      name={display.name}
                      handle={role.handle}
                      avatar={role.avatar}
                      accentColor={role.accentColor}
                      providerInstanceId={role.providerInstanceId}
                      size={16}
                    />
                    {display.name}
                  </Button>
                );
              })}
            </div>
            {roles.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {gt`No roles yet.`}{" "}
                <Link
                  to="/settings/roles"
                  className="underline"
                  onClick={() => onOpenChange(false)}
                >
                  {gt`Set up roles`}
                </Link>
              </p>
            ) : null}
          </div>

          {roleIds.length > 1 && (
            <label className="mt-4 grid gap-1 text-xs">
              {gt`Coordinator`}
              <select
                className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                value={coordinator}
                onChange={(event) => setSelection(event.currentTarget.value)}
              >
                <option value="">{gt`Free discussion`}</option>
                {handles.map((handle) => (
                  <option key={handle} value={handle}>
                    @{handle}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="mt-4 grid grid-cols-3 gap-2">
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
            <label className="grid gap-1 text-xs">
              {gt`Unmentioned messages`}
              <select
                className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                value={policy}
                onChange={(event) =>
                  setPolicy(
                    event.currentTarget.value === "member"
                      ? undefined
                      : (event.currentTarget.value as RoomCreateInput["unmentionedPolicy"]),
                  )
                }
              >
                {singleRole && <option value="member">{initialRole.name}</option>}
                <option value="none">{gt`Nobody`}</option>
                <option value="last_speaker">
                  {roleIds.length > 1 && coordinator ? gt`Coordinator` : gt`Last speaker`}
                </option>
                <option value="all">{gt`Everyone`}</option>
              </select>
            </label>
          </div>
          {error === null ? null : (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>
            {gt`Cancel`}
          </Button>
          <Button size="sm" disabled={disabled} onClick={() => void submit()}>
            {saving ? gt`Creating…` : gt`Create room`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
