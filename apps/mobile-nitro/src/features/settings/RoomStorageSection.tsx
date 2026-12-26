import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  roomStatusLabels,
  roomStorageLabels as labels,
  roomStorageBytes,
} from "@t3tools/client-runtime/state/rooms";
import {
  ROOM_STORAGE_WARNING_BYTES,
  type RoomStorageAction,
  type RoomId,
} from "@t3tools/contracts/rooms";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { formatBytes } from "@t3tools/shared/formatBytes";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Fragment, useState } from "react";
import { manageRoomStorage, roomLifecycle, roomStorage } from "../../state/rooms.ts";
import { useMessages } from "../../i18n/messages.ts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { appAtomRegistry } from "../../state/registry.ts";
import { GroupedSection, GroupedRow } from "../../ui/Grouped.tsx";
import { ToggleRow, ConfirmRow } from "./controls.tsx";

type Action =
  | RoomStorageAction
  | { action: "archive"; roomId: RoomId }
  | { action: "restore"; roomId: RoomId };
export function RoomStorageSection({
  environmentId,
  name,
}: {
  environmentId: EnvironmentId;
  name: string;
}) {
  const m = useMessages();
  const query = roomStorage({ environmentId, input: {} });
  const state = useAtomValue(query);
  const refresh = useAtomRefresh(query);
  const report = AsyncResult.getOrElse(state, () => null);
  const canManage = useAtomValue(manageRoomStorage.permissionAtom(environmentId));
  const canArchive = useAtomValue(roomLifecycle.permissionAtom(environmentId));
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState<RoomId | null>(null);
  const disabled = pending || state.waiting;
  const run = async (input: Action) => {
    if (disabled) return;
    setPending(true);
    try {
      if (input.action === "archive" || input.action === "restore") {
        const result = await runAtomCommand(
          appAtomRegistry,
          roomLifecycle,
          { environmentId, input },
          { label: "room archive" },
        );
        setFailed(result._tag !== "Success");
        refresh();
      } else {
        const result = await runAtomCommand(
          appAtomRegistry,
          manageRoomStorage,
          { environmentId, input },
          { label: "room storage" },
        );
        setFailed(result._tag !== "Success");
      }
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  };
  const footer =
    failed || state._tag === "Failure"
      ? m(labels.failed)
      : report && report.bytes >= ROOM_STORAGE_WARNING_BYTES
        ? m(labels.warning)
        : m(labels.estimate);
  const title = `${m(labels.title)} · ${name}`;
  return (
    <GroupedSection title={title} footer={footer}>
      <GroupedRow
        icon="arrow.clockwise"
        title={m(labels.refresh)}
        detail={report ? formatBytes(report.bytes) : "…"}
        onPress={refresh}
        disabled={disabled}
      />
      {report && (
        <ToggleRow
          title={m(labels.automatic)}
          description={m(labels.retention)}
          value={report.automatic}
          disabled={!canManage || disabled}
          onChange={(enabled) => void run({ action: "automatic", enabled })}
        />
      )}
      {report && (
        <ConfirmRow
          destructive
          icon="trash"
          title={m(report.expired ? labels.clean : labels.none)}
          detail={String(report.expired)}
          confirmTitle={m(labels.confirm)}
          disabled={!report.expired || !canManage || disabled}
          onConfirm={() => void run({ action: "clean" })}
        />
      )}
      {report?.rooms.map((room) => {
        const archived = room.status === "archived";
        const open = room.id === expanded;
        const details = [m(roomStatusLabels[room.status]), formatBytes(roomStorageBytes(room))];
        if (open)
          details.push(
            `${m(labels.messages)} ${formatBytes(room.messageBytes)} · ${m(labels.activity)} ${formatBytes(room.activityBytes)}`,
            `${m(labels.threads)} ${formatBytes(room.threadBytes)} · ${m(labels.attachments)} ${formatBytes(room.attachmentBytes)}`,
            room.summary,
            room.busy ? m(labels.busy) : "",
          );
        const description = details.filter(Boolean).join(open ? "\n" : " · ");
        return (
          <Fragment key={room.id}>
            <GroupedRow
              icon="person.2"
              title={room.title}
              subtitle={description}
              onPress={() => setExpanded(open ? null : room.id)}
            />
            {open && (
              <GroupedRow
                icon="archivebox"
                title={m(archived ? labels.restore : labels.archive)}
                disabled={!canArchive || disabled || room.busy || room.status === "stopping"}
                onPress={() =>
                  void run({ action: archived ? "restore" : "archive", roomId: room.id })
                }
              />
            )}
            {open && archived && room.removableBytes > 0 && (
              <ConfirmRow
                destructive
                icon="trash"
                title={m(labels.files)}
                detail={formatBytes(room.removableBytes)}
                confirmTitle={m(labels.confirmFiles)}
                disabled={!canManage || disabled}
                onConfirm={() => void run({ action: "attachments", roomId: room.id })}
              />
            )}
          </Fragment>
        );
      })}
    </GroupedSection>
  );
}
