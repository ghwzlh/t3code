import { useAtomValue } from "@effect/atom-react";
import {
  ROOM_STARTER_ROLES,
  roomRoleDisplay,
  type RoomStarterRole,
} from "@t3tools/client-runtime/state/room-visuals";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RoomRole } from "@t3tools/contracts/rooms";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { createRoom, deleteRoomRole, roomRoles, saveRoomRole } from "../../state/rooms";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSettingsScope } from "../settings/SettingsScopeContext";
import { SettingsPageContainer, SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { CreateRoomDialog } from "./CreateRoomDialog";
import { RoleEditorDialog } from "./RoleEditorDialog";
import { RolesGallery } from "./RolesGallery";

export function RolesSettingsPage() {
  const gt = useGT();
  const { environment } = useSettingsScope();
  if (environment === null) {
    return (
      <SettingsPageContainer>
        <SettingsSection id="roles" title={gt`Agent roles`}>
          {null}
        </SettingsSection>
      </SettingsPageContainer>
    );
  }
  return (
    <SettingsPageContainer width="expanded">
      <SettingsSection id="roles" hideTitle title={gt`Agent roles`} variant="plain">
        <RolesSettings key={environment.environmentId} environmentId={environment.environmentId} />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

export function RolesSettings({
  environmentId,
  onDeleted,
}: {
  readonly environmentId: EnvironmentId;
  readonly onDeleted?: (role: RoomRole) => void;
}) {
  const m = useMessages();
  const navigate = useNavigate();
  const canStart = useAtomValue(createRoom.permissionAtom(environmentId));
  const [starting, setStarting] = useState<RoomRole | null>(null);
  const [installing, setInstalling] = useState(false);
  const gt = useGT();
  const rolesQuery = useEnvironmentQuery(roomRoles({ environmentId, input: {} }));
  const providers = (
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? []
  ).filter((provider) => provider.enabled && provider.installed && provider.models.length > 0);
  const savePermission = useAtomValue(saveRoomRole.permissionAtom(environmentId));
  const saveRole = useAtomCommand(saveRoomRole);
  const removeRole = useAtomCommand(deleteRoomRole);
  const [editing, setEditing] = useState<RoomRole | RoomStarterRole | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const roles = rolesQuery.data?.roles ?? [];

  const installStarters = async () => {
    const provider = providers[0];
    const model =
      provider?.models.find((item) => item.isDefault)?.slug ?? provider?.models[0]?.slug;
    if (provider === undefined || model === undefined) {
      setError(gt`Connect a provider before adding starter roles.`);
      return;
    }
    setError(null);
    setInstalling(true);
    for (const starter of ROOM_STARTER_ROLES) {
      if (roles.some((role) => role.handle === starter.handle || role.id === starter.handle))
        continue;
      const result = await saveRole({
        environmentId,
        input: {
          ...starter,
          providerInstanceId: provider.instanceId,
          modelSelection: { instanceId: provider.instanceId, model },
          runtimeMode: "auto",
          interactionMode: "default",
        },
      });
      if (result._tag !== "Success") {
        setError(formatEnvironmentQueryError(result.cause, m));
        break;
      }
    }
    rolesQuery.refresh();
    setInstalling(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <h2 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
            {gt`Agent roles`}
            <span className="rounded-lg border border-border/70 bg-card px-2 py-0.5 text-xs font-medium text-muted-foreground shadow-xs">
              {roles.length}
            </span>
          </h2>
          <p className="text-sm text-muted-foreground">{gt`Reusable names, faces, and instructions for room members.`}</p>
        </div>
        <Button disabled={!savePermission || installing} onClick={() => setEditing("new")}>
          <PlusIcon />
          {gt`New role`}
        </Button>
      </div>
      <RolesGallery
        environmentId={environmentId}
        roles={roles}
        canManage={savePermission}
        providers={providers}
        busy={installing}
        onTemplate={setEditing}
        onStart={canStart ? setStarting : undefined}
        onEdit={(role) => setEditing(role)}
        onInstallStarters={() => void installStarters()}
      />
      {error === null ? null : (
        <p role="alert" className="px-3 py-3 text-sm text-destructive wrap-anywhere sm:px-4">
          {error}
        </p>
      )}
      {starting && (
        <CreateRoomDialog
          open
          environmentId={environmentId}
          roles={roles}
          initialRole={{ id: starting.id, name: roomRoleDisplay(starting, m).name }}
          onOpenChange={(open) => {
            if (!open) setStarting(null);
          }}
          onCreated={(room) =>
            void navigate({
              to: "/$environmentId/rooms/$roomId",
              params: { environmentId, roomId: room.id },
            })
          }
        />
      )}
      {editing && (
        <RoleEditorDialog
          open
          environmentId={environmentId}
          role={editing !== "new" && "id" in editing ? editing : undefined}
          template={editing !== "new" && !("id" in editing) ? editing : undefined}
          providers={providers}
          canSave={savePermission}
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
          onSave={async (input) => {
            const result = await saveRole({ environmentId, input });
            if (result._tag !== "Success") {
              throw new Error(formatEnvironmentQueryError(result.cause, m));
            }
            rolesQuery.refresh();
          }}
          onDelete={async (role) => {
            const result = await removeRole({ environmentId, input: { roleId: role.id } });
            if (result._tag !== "Success") {
              throw new Error(formatEnvironmentQueryError(result.cause, m));
            }
            rolesQuery.refresh();
            onDeleted?.(role);
          }}
        />
      )}
    </div>
  );
}
