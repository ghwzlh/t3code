import { useAtomValue } from "@effect/atom-react";
import {
  roomStorageLabels as labels,
  roomStatusLabels,
  roomStorageBytes,
} from "@t3tools/client-runtime/state/rooms";
import {
  ROOM_STORAGE_WARNING_BYTES,
  type RoomStorageAction,
  type RoomId,
} from "@t3tools/contracts/rooms";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { formatBytes } from "../../lib/formatBytes";
import { useEnvironmentQuery } from "../../state/query";
import { manageRoomStorage, roomLifecycle, roomStorage } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPopup,
  DialogFooter,
  DialogDescription,
  DialogTitle,
} from "../ui/dialog";
import { Switch } from "../ui/switch";
import { SettingsSection, SettingsRow } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";

export function RoomStorageSettings() {
  const { connectedEnvironments, scope } = useSettingsScope();
  const m = useMessages();
  const supported = connectedEnvironments.filter(
    (e) => e.serverConfig?.environment.capabilities.roomStorage,
  );
  if (!supported.length || scope.kind === "project" || scope.kind === "checkout") return null;
  return (
    <SettingsSection
      id="room-storage"
      title={m(labels.title)}
      description={m(labels.estimate)}
      variant="plain"
    >
      {supported.map((env) => (
        <RoomStoragePanel
          key={env.environmentId}
          environmentId={env.environmentId}
          name={settingsScopeEnvironmentLabel(env, connectedEnvironments)}
        />
      ))}
    </SettingsSection>
  );
}

type Operation =
  | RoomStorageAction
  | { action: "restore"; roomId: RoomId }
  | { action: "archive"; roomId: RoomId };
function RoomStoragePanel({ environmentId, name }: { environmentId: EnvironmentId; name: string }) {
  const m = useMessages();
  const gt = useGT();
  const query = useEnvironmentQuery(roomStorage({ environmentId, input: {} }));
  const data = query.data;
  const manage = useAtomCommand(manageRoomStorage);
  const control = useAtomCommand(roomLifecycle);
  const canManage = useAtomValue(manageRoomStorage.permissionAtom(environmentId));
  const canArchive = useAtomValue(roomLifecycle.permissionAtom(environmentId));
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState<RoomStorageAction | null>(null);
  const run = async (input: Operation) => {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      if (input.action === "archive" || input.action === "restore") {
        const result = await control({ environmentId, input });
        if (result._tag !== "Success") setFailed(true);
        query.refresh();
      } else {
        const result = await manage({ environmentId, input });
        if (result._tag !== "Success") setFailed(true);
      }
    } catch {
      setFailed(true);
    } finally {
      setConfirm(null);
      setPending(false);
    }
  };
  const disabled = pending || query.isPending;
  const files =
    confirm?.action === "attachments"
      ? data?.rooms.find((room) => room.id === confirm.roomId)
      : null;
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs text-muted-foreground">{name}</div>
          <div className="text-xl font-medium tabular-nums">
            {data ? formatBytes(data.bytes) : "…"}
          </div>
        </div>
        <Button size="sm" variant="outline" disabled={disabled} onClick={query.refresh}>
          {m(labels.refresh)}
        </Button>
      </div>
      {(failed || query.error) && (
        <p role="alert" className="px-4 pb-3 text-sm text-destructive">
          {query.error ?? m(labels.failed)}
        </p>
      )}
      {data && (
        <>
          {data.bytes >= ROOM_STORAGE_WARNING_BYTES && (
            <div role="status" className="px-4 pb-3 text-sm text-warning">
              {m(labels.warning)}
            </div>
          )}
          <div className="divide-y divide-border border-t border-border">
            <SettingsRow
              title={m(labels.automatic)}
              description={m(labels.retention)}
              control={
                <Switch
                  aria-label={m(labels.automatic)}
                  checked={data.automatic}
                  disabled={!canManage || disabled}
                  onCheckedChange={(enabled) => void run({ action: "automatic", enabled })}
                />
              }
            />
            <SettingsRow
              title={
                data.expired
                  ? gt`${{ count: data.expired }} expired activity records`
                  : m(labels.none)
              }
              control={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canManage || disabled || !data.expired}
                  onClick={() => setConfirm({ action: "clean" })}
                >
                  {m(labels.clean)}
                </Button>
              }
            />
            {!data.rooms.length && (
              <p className="px-4 py-3 text-sm text-muted-foreground">{m(labels.empty)}</p>
            )}
            {data.rooms.map((room) => {
              const archived = room.status === "archived";
              const categories = [
                [m(labels.messages), room.messageBytes],
                [m(labels.activity), room.activityBytes],
                [m(labels.threads), room.threadBytes],
                [m(labels.attachments), room.attachmentBytes],
              ] as const;
              return (
                <details key={room.id} className="group/room px-4 py-3 text-sm">
                  <summary className="flex cursor-pointer list-none items-center gap-2">
                    <span aria-hidden className="text-muted-foreground group-open/room:rotate-90">
                      ›
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">{room.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {m(roomStatusLabels[room.status])}
                    </span>
                    <span className="tabular-nums">{formatBytes(roomStorageBytes(room))}</span>
                  </summary>
                  <dl className="mt-3 grid grid-cols-2 gap-3 rounded-lg bg-muted/50 p-3 text-xs sm:grid-cols-4">
                    {categories.map(([label, size]) => (
                      <div key={label}>
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="mt-1 font-medium tabular-nums">{formatBytes(size)}</dd>
                      </div>
                    ))}
                  </dl>
                  {room.summary && (
                    <div className="mt-3 text-xs">
                      <span className="font-medium">
                        {m(labels.summary)} · {gt`${{ count: room.messages }} messages`}
                      </span>
                      <p className="mt-1 leading-relaxed break-words whitespace-pre-wrap text-muted-foreground">
                        {room.summary}
                      </p>
                    </div>
                  )}
                  {room.busy && (
                    <p className="mt-2 text-xs text-muted-foreground">{m(labels.busy)}</p>
                  )}
                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    {archived && room.removableBytes > 0 && (
                      <Button
                        size="sm"
                        variant="ghost-destructive"
                        disabled={disabled || !canManage}
                        onClick={() => setConfirm({ action: "attachments", roomId: room.id })}
                      >
                        {m(labels.files)} · {formatBytes(room.removableBytes)}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!canArchive || disabled || room.busy || room.status === "stopping"}
                      onClick={() =>
                        void run({ action: archived ? "restore" : "archive", roomId: room.id })
                      }
                    >
                      {m(archived ? labels.restore : labels.archive)}
                    </Button>
                  </div>
                </details>
              );
            })}
          </div>
        </>
      )}
      <Dialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open && !pending) setConfirm(null);
        }}
      >
        <DialogPopup className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{files ? files.title : name}</DialogTitle>
            <DialogDescription>
              {m(confirm?.action === "attachments" ? labels.confirmFiles : labels.confirm)}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => setConfirm(null)}
            >{gt`Cancel`}</Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={!canManage || disabled}
              onClick={() => {
                if (confirm) void run(confirm);
              }}
            >
              {m(confirm?.action === "attachments" ? labels.files : labels.clean)}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
