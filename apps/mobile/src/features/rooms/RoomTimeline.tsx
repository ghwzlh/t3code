import { useAtomValue } from "@effect/atom-react";
import { orchestrationEnvironment } from "../../state/orchestration";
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
import { AppTextInput } from "../../components/ui/AppText";
import { roomHistory, updateRoomMemory } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import type { RoomMessage } from "@t3tools/contracts/rooms";
import { Button } from "../../components/ui/Button";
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
import { roomRoleDisplay, roomSenderName } from "@t3tools/client-runtime/state/room-visuals";
import { splitRoomMentions, type Room } from "@t3tools/contracts/rooms";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useAssetUrlState } from "../../state/assets";
import { WorkLogPressable } from "../threads/work-log-layout";
import { RoomGlyph } from "./RoomGlyph";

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
  const gt = useGT();
  const m = useMessages();
  const members = current.members.filter((member) => member.status !== "removed");
  const mentionMembers = members.map((member) => ({
    id: member.id,
    handle: member.role.handle,
    name: roomRoleDisplay(member.role, m).name,
  }));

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
  const history = useAtomCommand(roomHistory);
  const updateMemory = useAtomCommand(updateRoomMemory);
  const save = (memory: Room["memory"]) =>
    updateMemory({
      environmentId,
      input: { roomId: room.id, content: memory.content, expectedVersion: memory.version },
    });
  const read: ReadRoomPage = async (input: RoomGetInput) => {
    const result = await history({ environmentId, input });
    if (result._tag !== "Success") throw result.cause;
    return result.value;
  };
  const rows = roomTimeline(room).map((row) => {
    const { id, sender, message } = row;
    const label = roomRowLabel(row, m);
    const context = row.context && (
      <AppText className="text-xs text-foreground-muted" numberOfLines={2}>
        ↳ {row.context}
      </AppText>
    );
    const work = row.blocks.map((group) => (
      <RoomWork
        key={group.id}
        group={group}
        read={read}
        room={room}
        environmentId={environmentId}
      />
    ));
    if (sender.kind === "system")
      return (
        <View key={id} className="gap-1.5">
          <AppText className="self-center text-xs text-foreground-muted">{message?.text}</AppText>
          {work}
        </View>
      );
    if (sender.kind === "human")
      return (
        <View key={id} className="flex-row items-start justify-end gap-2">
          <View className="max-w-[82%] gap-1.5 rounded-2xl rounded-tr-sm bg-secondary px-3 py-2">
            {context}
            {message?.attachments?.length ? (
              <RoomAttachments attachments={message.attachments} environmentId={environmentId} />
            ) : null}
            {message?.text ? <MentionText text={message.text} members={mentionMembers} /> : null}
          </View>
          <RoomGlyph name={gt`You`} accentColor="mist" size={32} />
        </View>
      );
    const member = room.members.find((candidate) => candidate.id === sender.memberId);
    const name = roomSenderName(room, sender, m) ?? gt`Room`;
    return (
      <View key={id} className="flex-row items-start gap-2">
        <RoomGlyph name={name} accentColor={member?.role.accentColor ?? "stone"} size={32} />
        <View className="flex-1 gap-1.5">
          <AppText className="text-sm font-t3-semibold">{name}</AppText>
          {label && <AppText className="text-xs text-foreground-muted">{label}</AppText>}
          {context}
          {work}
          {message?.attachments?.length ? (
            <RoomAttachments attachments={message.attachments} environmentId={environmentId} />
          ) : null}
          {(message?.text || row.draft) && (
            <AppText className="self-start rounded-2xl rounded-tl-sm bg-secondary px-3 py-2 text-sm leading-6">
              {row.reportPreview && !expanded.includes(id)
                ? row.reportPreview
                : message?.text || row.draft}
            </AppText>
          )}
          {message?.finalAnswer && (
            <View>
              <Button
                size="compact"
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
              {expanded.includes(id) && <AppText selectable>{message.finalAnswer}</AppText>}
            </View>
          )}
          {row.reportPreview && (
            <Button
              size="compact"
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
              <AppText selectable className="text-sm leading-6">
                {m(item.kind === "request" ? labels.request : labels.assignment)} · @{item.handle} ·{" "}
                {roomDeliveryLabel(item.status, m)}
                {"\n"}
                {item.task}
              </AppText>
              {onRetry &&
                ["interrupted", "failed", "undelivered", "cancelled"].includes(item.status) && (
                  <Button
                    size="compact"
                    tone="text"
                    label={m(labels.retry)}
                    onPress={() => onRetry(`@${item.handle} ${item.task}`)}
                  />
                )}
            </View>
          ))}
          {row.run && !message && !row.task && (
            <View>
              <AppText selectable className="text-sm leading-6">
                {roomDeliveryLabel(row.run.status, m)}
              </AppText>
              {onRetry && (
                <Button
                  size="compact"
                  tone="text"
                  label={m(labels.continue)}
                  onPress={() => onRetry(roomRetryText(room, row.run!, m))}
                />
              )}
            </View>
          )}
          {message && onReply && sender.kind === "agent" && (
            <Button size="compact" tone="text" label={gt`Reply`} onPress={() => onReply(message)} />
          )}
        </View>
      </View>
    );
  });
  return (
    <>
      <Button
        size="compact"
        tone="text"
        label={m(labels.details)}
        onPress={() => setPanel(!panel)}
      />
      {panel && (
        <View>
          {[labels.tasks, labels.members, labels.memory, labels.activity].map((label, index) => (
            <Button key={m(label)} label={m(label)} onPress={() => setTab(index)} />
          ))}
          {tab === 0 &&
            (!room.receipts?.length ? (
              <AppText selectable className="text-sm leading-6">
                {m(labels.empty)}
              </AppText>
            ) : (
              room.receipts.map((item) => (
                <View key={item.messageId + item.ordinal}>
                  <AppText selectable className="text-sm leading-6">
                    @{item.handle} · {roomDeliveryLabel(item.status, m)} · {item.task}
                  </AppText>
                </View>
              ))
            ))}
          {tab === 1 &&
            room.members.map((member) => (
              <View key={member.id}>
                <AppText selectable className="text-sm leading-6">
                  @{member.role.handle} · {member.role.modelSelection.model} ·{" "}
                  {roomDeliveryLabel(memberRun(room, member.id)?.status, m)}
                  {"\n"}
                  {member.environmentId ?? room.worktreePath ?? room.projectId}
                </AppText>
              </View>
            ))}
          {tab === 2 && (
            <View>
              <AppText selectable className="text-sm leading-6">
                v{displayed.version} ·{" "}
                {displayed.updatedBy
                  ? room.members.find((member) => member.id === displayed.updatedBy)?.role.name
                  : m(labels.you)}{" "}
                · {new Date(displayed.updatedAt).toLocaleString()}
              </AppText>
              <Button
                size="compact"
                tone="text"
                label={m(labels.document)}
                onPress={() => setSection("")}
              />
              {memorySections.map((key, index) => (
                <Button
                  size="compact"
                  tone="text"
                  key={key}
                  label={m(memoryTitles[index]!)}
                  onPress={() => setSection(key)}
                />
              ))}
              {revision || !canSave ? (
                <AppText selectable className="text-sm leading-6">
                  {value}
                </AppText>
              ) : (
                <AppTextInput
                  multiline
                  readOnly={savingMemory}
                  value={value}
                  onChangeText={change}
                  className="min-h-24 rounded-xl border border-border p-2"
                />
              )}
              {stale && (
                <AppText selectable className="text-sm leading-6">
                  {m(labels.stale)}
                </AppText>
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
                  size="compact"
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
                  size="compact"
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
                  size="compact"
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
                <AppText selectable className="text-sm leading-6">
                  #{run.throughSequence} · @
                  {room.members.find((member) => member.id === run.memberId)?.role.handle} ·{" "}
                  {roomDeliveryLabel(run.status, m)} · {formatMessageTimestamp(run.updatedAt)}
                </AppText>
              </View>
            ))}
        </View>
      )}
      {error ? (
        <AppText selectable className="text-sm leading-6">
          {error}
        </AppText>
      ) : null}
      {first > 1 && (
        <Button
          size="compact"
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
    <View className="flex-row flex-wrap gap-1.5">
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
      size="compact"
      tone="secondary"
      label={attachment.name}
      disabled={url === null}
      onPress={() => {
        if (url !== null) void tryOpenExternalUrl(url, "file-preview");
      }}
    />
  );
}

function MentionText({
  text,
  members,
}: {
  readonly text: string;
  readonly members: ReadonlyArray<{
    readonly id: string;
    readonly handle: string;
    readonly name: string;
  }>;
}) {
  const segments = splitRoomMentions(text, members);
  const keyed = segments.map((segment, index) => ({
    segment,
    key: `${segments
      .slice(0, index)
      .reduce(
        (total, earlier) =>
          total + (earlier.kind === "mention" ? earlier.label.length : earlier.text.length),
        0,
      )}`,
  }));
  return (
    <AppText className="text-sm leading-6">
      {keyed.map(({ segment, key }) =>
        segment.kind === "mention" ? (
          <AppText key={key} className="font-t3-medium text-primary-text">
            {segment.label}
          </AppText>
        ) : (
          segment.text
        ),
      )}
    </AppText>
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
    }
    setBusy(false);
  };
  const locale = useLocale();
  const items = roomWorkItems(group, page);
  const [expanded, setExpanded] = useState(false);
  const m = useMessages();
  return (
    <View>
      <WorkLogPressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => {
          if (!expanded && (page?.failuresOnly || roomWorkNeedsHistory(group))) void load(false);
          setExpanded(!expanded);
        }}
      >
        <SymbolView
          name={
            group.toolCount
              ? { ios: "hammer", android: "construction" }
              : { ios: "brain", android: "psychology" }
          }
          size={15}
          tintColorClassName="accent-icon-muted"
        />
        <AppText className="flex-1 text-sm text-foreground-muted">
          {roomWorkSummary(group, m, page?.failuresOnly ? group.items : items, locale)}
        </AppText>
        <AppText className="text-xs tabular-nums text-foreground-muted">
          {formatMessageTimestamp(group.createdAt)}
        </AppText>
        <SymbolView
          name={expanded ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-icon-muted"
        />
      </WorkLogPressable>
      {expanded && (
        <View className="gap-1 pl-4">
          {group.run && (
            <View>
              {(group.run.failures > 0 || page?.failuresOnly) && (
                <Button
                  size="compact"
                  tone="text"
                  label={m(page?.failuresOnly ? labels.all : labels.failed)}
                  onPress={() => void load(!page?.failuresOnly)}
                />
              )}
              {page?.more && (
                <Button
                  size="compact"
                  tone="text"
                  label={m(labels.more)}
                  onPress={() => void load(page.failuresOnly, page)}
                />
              )}
              {((group.running && roomWorkNeedsHistory(group)) || error) && (
                <Button
                  size="compact"
                  tone="text"
                  label={m(labels.refresh)}
                  onPress={() => void load(!!page?.failuresOnly)}
                />
              )}
              {busy && (
                <AppText selectable className="text-sm leading-6">
                  {m(labels.loading)}
                </AppText>
              )}
              {error && (
                <AppText selectable className="text-sm leading-6">
                  {m(labels.error)}
                </AppText>
              )}
              {group.run.removed > 0 && (
                <AppText selectable className="text-sm leading-6">
                  {m(labels.cleaned)}
                </AppText>
              )}
              {page?.failuresOnly && !items.length && (
                <AppText selectable className="text-sm leading-6">
                  {m(labels.noFailed)}
                </AppText>
              )}
            </View>
          )}
          {items.map((item) => {
            const member = room.members.find((member) => member.id === item.memberId);
            return (
              <View key={item.id}>
                <AppText selectable className="text-sm leading-6">
                  {roomWorkDetail(item, m)}
                </AppText>
                {item.kind === "tool" && item.sourceItemId && member && (
                  <View>
                    <Button
                      size="compact"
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
  const m = useMessages();
  const detail = useAtomValue(
    orchestrationEnvironment.turnItem({
      environmentId,
      input: { threadId: member.threadId, itemId, revision: item.status },
    }),
  );
  const full = AsyncResult.getOrElse(detail, () => null)?.item;
  return (
    <AppText selectable className="text-sm leading-6">
      {full && full.runId === item.runId
        ? roomToolOutput(full) || m(labels.output)
        : AsyncResult.isInitial(detail)
          ? m(labels.loading)
          : m(labels.output)}
    </AppText>
  );
}
