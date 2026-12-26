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
import { manageRoomStorage, roomLifecycle, roomStorage } from "../../state/rooms";
import { useMessages } from "gt-react-native";
import { Alert } from "react-native";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useAtomCommand } from "../../state/use-atom-command";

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
  const manage = useAtomCommand(manageRoomStorage);
  const control = useAtomCommand(roomLifecycle);
  const disabled = pending || state.waiting;
  const run = async (input: Action) => {
    if (disabled) return;
    setPending(true);
    const lifecycle = input.action === "archive" || input.action === "restore";
    try {
      if (lifecycle) {
        const result = await control({ environmentId, input });
        setFailed(result._tag !== "Success");
        refresh();
      } else {
        const result = await manage({ environmentId, input });
        setFailed(result._tag !== "Success");
      }
    } catch {
      setFailed(true);
    }
    setPending(false);
  };
  const footer =
    failed || state._tag === "Failure"
      ? m(labels.failed)
      : report && report.bytes >= ROOM_STORAGE_WARNING_BYTES
        ? m(labels.warning)
        : m(labels.estimate);
  const title = `${m(labels.title)} · ${name}`;
  const confirm = (input: RoomStorageAction) => {
    const files = input.action === "attachments";
    Alert.alert(title, m(files ? labels.confirmFiles : labels.confirm), [
      { text: m(labels.cancel), style: "cancel" },
      {
        text: m(files ? labels.files : labels.clean),
        style: "destructive",
        onPress: () => void run(input),
      },
    ]);
  };
  return (
    <SettingsSection title={title} footer={footer}>
      <SettingsRow
        icon="arrow.clockwise"
        label={m(labels.refresh)}
        value={report ? formatBytes(report.bytes) : "…"}
        onPress={refresh}
        disabled={disabled}
      />
      {report && (
        <SettingsSwitchRow
          icon="clock"
          label={m(labels.automatic)}
          subtitle={m(labels.retention)}
          value={report.automatic}
          disabled={!canManage || disabled}
          onValueChange={(enabled) => void run({ action: "automatic", enabled })}
        />
      )}
      {report && (
        <SettingsRow
          icon="trash"
          label={m(report.expired ? labels.clean : labels.none)}
          value={String(report.expired)}
          disabled={!report.expired || !canManage || disabled}
          onPress={() => confirm({ action: "clean" })}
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
            <SettingsRow
              icon="person.2"
              label={room.title}
              valuePosition="below"
              value={description}
              onPress={() => setExpanded(open ? null : room.id)}
            />
            {open && (
              <SettingsRow
                icon="archivebox"
                label={m(archived ? labels.restore : labels.archive)}
                disabled={!canArchive || disabled || room.busy || room.status === "stopping"}
                onPress={() =>
                  void run({ action: archived ? "restore" : "archive", roomId: room.id })
                }
              />
            )}
            {open && archived && room.removableBytes > 0 && (
              <SettingsRow
                icon="trash"
                label={m(labels.files)}
                value={formatBytes(room.removableBytes)}
                disabled={!canManage || disabled}
                onPress={() => confirm({ action: "attachments", roomId: room.id })}
              />
            )}
          </Fragment>
        );
      })}
    </SettingsSection>
  );
}
