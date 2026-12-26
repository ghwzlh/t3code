import { useAtomValue } from "@effect/atom-react";
import { orchestrationEnvironment } from "../../state/orchestration.ts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { RoomActivity, RoomMember, RoomGetInput } from "@t3tools/contracts/rooms";
import type { EnvironmentId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import {
  roomDeliveryLabel,
  roomPanelLabels as labels,
  roomToolOutput,
  roomRetryText,
  readRoomTools,
  type ReadRoomPage,
  type RoomToolPage,
  memorySections,
  memoryTitles,
  memoryParts,
  setMemoryPart,
  mergeHistoryPages,
  preserveDisplacedHistory,
  roomHistoryPage,
  type RoomHistoryPage,
  memberRun,
} from "@t3tools/client-runtime/state/rooms";
import { TextInput } from "nitro-ui-renderer";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { appAtomRegistry } from "../../state/registry.ts";
import { roomHistory, updateRoomMemory } from "../../state/rooms.ts";
import type { RoomMessage } from "@t3tools/contracts/rooms";
import { Button } from "../../ui/Button.tsx";
import { useState } from "react";
import { formatMessageTimestamp } from "@t3tools/shared/messageTimestamp";
import {
  roomTimeline,
  roomRowLabel,
  roomWorkNeedsHistory,
  roomWorkItems,
  roomWorkSummary,
  roomWorkDetail,
  type RoomWorkGroup,
} from "@t3tools/client-runtime/state/rooms";
import { roomSenderName } from "@t3tools/client-runtime/state/room-visuals";
import type { Room } from "@t3tools/contracts/rooms";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useLocale, useMessages } from "../../i18n/messages.ts";
import { useTheme } from "../../ui/theme.ts";
import { openUrl } from "../../platform/native.ts";
import { useAssetUrlState } from "../../state/assets.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { RoomGlyph } from "./RoomGlyph.tsx";

export function RoomTimeline({
  room: current,
  environmentId,
  onRetry,
  onReply,
}: {
  readonly room: Room;
  readonly environmentId: EnvironmentId;
  readonly onRetry?: ((text: string) => void) | undefined;
  readonly onReply?: ((message: RoomMessage) => void) | undefined;
}) {
  const m = useMessages();
  const theme = useTheme();
  const [expanded, setExpanded] = useState<string[]>([]);
  const [older, setOlder] = useState<readonly RoomHistoryPage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [previousRoom, setPreviousRoom] = useState<Room | null>(null);
  if (current !== previousRoom) {
    setPreviousRoom(current);
    const preserved = preserveDisplacedHistory(previousRoom, current, older, loadingHistory);
    if (preserved !== older) setOlder(preserved);
  }
  const [panel, setPanel] = useState(false);
  const [tab, setTab] = useState(0);
  const [error, setError] = useState("");
  const room = { ...current, ...roomHistoryPage(current, older) };
  const first = room.messages[0]?.sequence ?? 1;
  const [draft, setDraft] = useState<Room["memory"]>();
  const [revision, setRevision] = useState<Room["memory"]>();
  const [savingMemory, setSavingMemory] = useState(false);
  const [section, setSection] = useState("");
  const displayed = revision ?? draft ?? room.memory;
  const value = section
    ? (memoryParts(displayed.content).parts.get(section) ?? "")
    : displayed.content;
  const canSave = useAtomValue(updateRoomMemory.permissionAtom(environmentId));
  const stale = draft && draft.version !== room.memory.version;
  const change = (next: string) => {
    if (savingMemory) return;
    setDraft({
      ...displayed,
      content: section ? setMemoryPart(displayed.content, section, next) : next,
    });
  };
  const history = (args: { environmentId: EnvironmentId; input: RoomGetInput }) =>
    runAtomCommand(appAtomRegistry, roomHistory, args, { label: "room history" });
  const save = (memory: Room["memory"]) =>
    runAtomCommand(
      appAtomRegistry,
      updateRoomMemory,
      {
        environmentId,
        input: { roomId: room.id, content: memory.content, expectedVersion: memory.version },
      },
      { label: "room memory" },
    );
  const read: ReadRoomPage = async (input: RoomGetInput) => {
    const result = await history({ environmentId, input });
    if (result._tag !== "Success") throw result.cause;
    return result.value;
  };
  const rows = roomTimeline(room).map((row) => {
    const { id, sender, message } = row;
    const label = roomRowLabel(row, m);
    const human = sender.kind === "human";
    const name = human ? m(msg("You")) : (roomSenderName(room, sender, m) ?? m(msg("Room")));
    const member = room.members.find((candidate) => candidate.id === sender.memberId);
    return (
      <View key={id} layout={{ flexDirection: "row", gap: 8, padding: 12 }}>
        {sender.kind === "agent" && (
          <RoomGlyph name={name} accentColor={member?.role.accentColor ?? "stone"} size={32} />
        )}
        <View layout={{ flex: 1, gap: 4, alignItems: human ? "flex-end" : "flex-start" }}>
          <Text fontSize={12} color={theme.muted}>
            {name}
          </Text>
          {label ? (
            <Text fontSize={12} color={theme.muted}>
              {label}
            </Text>
          ) : null}
          {row.context ? (
            <Text fontSize={12} numberOfLines={2} color={theme.muted}>
              ↳ {row.context}
            </Text>
          ) : null}
          {row.blocks.map((group) => (
            <RoomWork
              key={group.id}
              group={group}
              read={read}
              room={room}
              environmentId={environmentId}
            />
          ))}
          {message?.attachments?.length ? (
            <RoomAttachments attachments={message.attachments} environmentId={environmentId} />
          ) : null}
          {(message?.text || row.draft) && (
            <Text fontSize={14} color={theme.foreground} numberOfLines={0}>
              {row.reportPreview && !expanded.includes(id)
                ? row.reportPreview
                : message?.text || row.draft}
            </Text>
          )}
          {message?.finalAnswer && (
            <View>
              <Button
                compact
                tone="text"
                label={m(expanded.includes(id) ? labels.collapse : labels.full)}
                onPress={() =>
                  setExpanded(
                    expanded.includes(id)
                      ? expanded.filter((key) => key !== id)
                      : [...expanded, id],
                  )
                }
              />
              {expanded.includes(id) && (
                <Text fontSize={14} numberOfLines={0} color={theme.foreground}>
                  {message.finalAnswer}
                </Text>
              )}
            </View>
          )}
          {row.reportPreview && (
            <Button
              compact
              tone="text"
              label={m(expanded.includes(id) ? labels.collapse : labels.full)}
              onPress={() =>
                setExpanded(
                  expanded.includes(id) ? expanded.filter((key) => key !== id) : [...expanded, id],
                )
              }
            />
          )}
          {row.receipts?.map((item) => (
            <View key={item.ordinal}>
              <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                {m(item.kind === "request" ? labels.request : labels.assignment)} · @{item.handle} ·{" "}
                {roomDeliveryLabel(item.status, m)}
                {"\n"}
                {item.task}
              </Text>
              {onRetry &&
                ["interrupted", "failed", "undelivered", "cancelled"].includes(item.status) && (
                  <Button
                    compact
                    tone="text"
                    label={m(labels.retry)}
                    onPress={() => onRetry(`@${item.handle} ${item.task}`)}
                  />
                )}
            </View>
          ))}
          {row.run && !message && !row.task && (
            <View>
              <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                {roomDeliveryLabel(row.run.status, m)}
              </Text>
              {onRetry && (
                <Button
                  compact
                  tone="text"
                  label={m(labels.continue)}
                  onPress={() => onRetry(roomRetryText(room, row.run!, m))}
                />
              )}
            </View>
          )}
          {message && onReply && sender.kind === "agent" && (
            <Button compact tone="text" label={m(msg("Reply"))} onPress={() => onReply(message)} />
          )}
        </View>
        {human && <RoomGlyph name={name} accentColor="mist" size={32} />}
      </View>
    );
  });
  return (
    <>
      <Button compact tone="text" label={m(labels.details)} onPress={() => setPanel(!panel)} />
      {panel && (
        <View>
          {[labels.tasks, labels.members, labels.memory, labels.activity].map((label, index) => (
            <Button key={m(label)} label={m(label)} onPress={() => setTab(index)} />
          ))}
          {tab === 0 &&
            (!room.receipts?.length ? (
              <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                {m(labels.empty)}
              </Text>
            ) : (
              room.receipts.map((item) => (
                <View key={item.messageId + item.ordinal}>
                  <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                    @{item.handle} · {roomDeliveryLabel(item.status, m)} · {item.task}
                  </Text>
                </View>
              ))
            ))}
          {tab === 1 &&
            room.members.map((member) => (
              <View key={member.id}>
                <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                  @{member.role.handle} · {member.role.modelSelection.model} ·{" "}
                  {roomDeliveryLabel(memberRun(room, member.id)?.status, m)}
                  {"\n"}
                  {member.environmentId ?? room.worktreePath ?? room.projectId}
                </Text>
              </View>
            ))}
          {tab === 2 && (
            <View>
              <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                v{String(displayed.version)} ·{" "}
                {displayed.updatedBy
                  ? (room.members.find((member) => member.id === displayed.updatedBy)?.role.name ??
                    displayed.updatedBy)
                  : m(labels.you)}{" "}
                · {new Date(displayed.updatedAt).toLocaleString()}
              </Text>
              <Button
                compact
                tone="text"
                label={m(labels.document)}
                onPress={() => setSection("")}
              />
              {memorySections.map((key, index) => (
                <Button
                  compact
                  tone="text"
                  key={key}
                  label={m(memoryTitles[index]!)}
                  onPress={() => setSection(key)}
                />
              ))}
              {revision || !canSave || savingMemory ? (
                <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                  {value}
                </Text>
              ) : (
                <TextInput
                  key={section + displayed.version}
                  multiline
                  defaultValue={value}
                  onTextChanged={(event) => change(event.text)}
                  layout={{ minHeight: 100 }}
                />
              )}
              {stale && (
                <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                  {m(labels.stale)}
                </Text>
              )}
              {draft && !revision && !stale && (
                <Button
                  label={m(labels.save)}
                  disabled={savingMemory || !canSave}
                  onPress={async () => {
                    if (!canSave || savingMemory || !draft || revision || stale) return;
                    const submitted = draft;
                    setSavingMemory(true);
                    const result = await save(submitted).finally(() => setSavingMemory(false));
                    if (result._tag === "Success") {
                      setDraft((current) =>
                        !current || current.content === submitted.content
                          ? undefined
                          : { ...current, version: submitted.version + 1 },
                      );
                      setError("");
                    } else setError(m(labels.stale));
                  }}
                />
              )}
              {draft && (
                <Button
                  compact
                  tone="text"
                  label={m(labels.reload)}
                  onPress={() => {
                    setDraft(undefined);
                    setError("");
                  }}
                />
              )}
              {displayed.version > 1 && (
                <Button
                  compact
                  tone="text"
                  label={m(labels.previous)}
                  onPress={async () => {
                    const page = await read({
                      roomId: room.id,
                      memoryVersion: displayed.version - 1,
                    }).catch(() => undefined);
                    if (page?.memoryRevision) {
                      setRevision(page.memoryRevision);
                      setError("");
                    } else setError(m(labels.unavailable));
                  }}
                />
              )}
              {revision && (
                <Button
                  compact
                  tone="text"
                  label={m(labels.current)}
                  onPress={() => setRevision(undefined)}
                />
              )}
            </View>
          )}
          {tab === 3 &&
            [...(room.runs ?? [])].reverse().map((run) => (
              <View key={run.id}>
                <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                  #{String(run.throughSequence)} · @
                  {room.members.find((member) => member.id === run.memberId)?.role.handle ??
                    run.memberId}{" "}
                  · {roomDeliveryLabel(run.status, m)} · {formatMessageTimestamp(run.updatedAt)}
                </Text>
              </View>
            ))}
        </View>
      )}
      {error ? (
        <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
          {error}
        </Text>
      ) : null}
      {first > 1 && (
        <Button
          compact
          tone="text"
          label={m(labels.earlier)}
          disabled={loadingHistory}
          onPress={async () => {
            if (loadingHistory) return;
            setLoadingHistory(true);
            const page = await read({ roomId: room.id, beforeSequence: first })
              .catch(() => undefined)
              .finally(() => setLoadingHistory(false));
            if (page) setOlder((pages) => mergeHistoryPages(pages, page));
            else setError(m(labels.unavailable));
          }}
        />
      )}
      {rows}
    </>
  );
}

function RoomAttachments({
  attachments,
  environmentId,
}: {
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly environmentId: EnvironmentId;
}) {
  return (
    <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {attachments.map((attachment) => (
        <RoomAttachmentChip
          key={attachment.id}
          attachment={attachment}
          environmentId={environmentId}
        />
      ))}
    </View>
  );
}

function RoomAttachmentChip({
  attachment,
  environmentId,
}: {
  readonly attachment: ChatAttachment;
  readonly environmentId: EnvironmentId;
}) {
  const urlState = useAssetUrlState(environmentId, {
    _tag: "attachment",
    attachmentId: attachment.id,
    fileName: attachment.name,
    mimeType: attachment.mimeType,
    disposition: "inline",
  });
  const url = urlState._tag === "Success" ? urlState.url : null;
  return (
    <Button
      compact
      tone="secondary"
      label={attachment.name}
      disabled={url === null}
      onPress={() => {
        if (url !== null) openUrl(url);
      }}
    />
  );
}

function RoomWork({
  group,
  read,
  room,
  environmentId,
}: {
  group: RoomWorkGroup;
  read: ReadRoomPage;
  room: Room;
  environmentId: EnvironmentId;
}) {
  const [page, setPage] = useState<RoomToolPage>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<string>();
  const load = async (failed: boolean, previous?: RoomToolPage) => {
    if (!group.run || busy) return;
    setBusy(true);
    setError(false);
    try {
      setPage(await readRoomTools(read, room.id, group.run.id, failed, previous));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  const locale = useLocale();
  const items = roomWorkItems(group, page);
  const [expanded, setExpanded] = useState(false);
  const m = useMessages();
  const theme = useTheme();
  return (
    <View layout={{ alignSelf: "stretch", gap: 4 }}>
      <Pressable
        onPress={() => {
          if (!expanded && (page?.failuresOnly || roomWorkNeedsHistory(group))) void load(false);
          setExpanded(!expanded);
        }}
        layout={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40 }}
      >
        <Icon name={group.toolCount ? "hammer" : "brain"} size={15} color={theme.iconSubtle} />
        <Text fontSize={14} color={theme.muted} layout={{ flex: 1 }} numberOfLines={0}>
          {roomWorkSummary(group, m, page?.failuresOnly ? group.items : items, locale)}
        </Text>
        <Text fontSize={12} color={theme.muted}>
          {formatMessageTimestamp(group.createdAt)}
        </Text>
        <Icon name={expanded ? "chevron.down" : "chevron.right"} size={12} color={theme.chevron} />
      </Pressable>
      {expanded && (
        <View layout={{ paddingLeft: 16, gap: 6 }}>
          {group.run && (
            <View>
              {(group.run.failures > 0 || page?.failuresOnly) && (
                <Button
                  compact
                  tone="text"
                  label={m(page?.failuresOnly ? labels.all : labels.failed)}
                  onPress={() => void load(!page?.failuresOnly)}
                />
              )}
              {page?.more && (
                <Button
                  compact
                  tone="text"
                  label={m(labels.more)}
                  onPress={() => void load(page.failuresOnly, page)}
                />
              )}
              {((group.running && roomWorkNeedsHistory(group)) || error) && (
                <Button
                  compact
                  tone="text"
                  label={m(labels.refresh)}
                  onPress={() => void load(!!page?.failuresOnly)}
                />
              )}
              {busy && (
                <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                  {m(labels.loading)}
                </Text>
              )}
              {error && (
                <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                  {m(labels.error)}
                </Text>
              )}
              {group.run.removed > 0 && (
                <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                  {m(labels.cleaned)}
                </Text>
              )}
              {page?.failuresOnly && !items.length && (
                <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                  {m(labels.noFailed)}
                </Text>
              )}
            </View>
          )}
          {items.map((item) => {
            const member = room.members.find((member) => member.id === item.memberId);
            return (
              <View key={item.id}>
                <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
                  {roomWorkDetail(item, m)}
                </Text>
                {item.kind === "tool" && item.sourceItemId && member && (
                  <View>
                    <Button
                      compact
                      tone="text"
                      label={m(labels.outputButton)}
                      onPress={() => setSelected(selected === item.id ? undefined : item.id)}
                    />
                    {selected === item.id && (
                      <RoomOutput
                        item={item}
                        itemId={item.sourceItemId}
                        member={member}
                        environmentId={member.environmentId ?? environmentId}
                      />
                    )}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

function RoomOutput({
  item,
  itemId,
  member,
  environmentId,
}: {
  item: RoomActivity;
  itemId: TurnItemId;
  member: RoomMember;
  environmentId: EnvironmentId;
}) {
  const theme = useTheme();
  const m = useMessages();
  const detail = useAtomValue(
    orchestrationEnvironment.turnItem({
      environmentId,
      input: { threadId: member.threadId, itemId, revision: item.status },
    }),
  );
  const full = AsyncResult.getOrElse(detail, () => null)?.item;
  return (
    <Text fontSize={13} numberOfLines={0} color={theme.foreground}>
      {full && full.runId === item.runId
        ? roomToolOutput(full) || m(labels.output)
        : AsyncResult.isInitial(detail)
          ? m(labels.loading)
          : m(labels.output)}
    </Text>
  );
}
