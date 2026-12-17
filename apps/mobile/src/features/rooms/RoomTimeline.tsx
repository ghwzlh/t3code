import { useState } from "react";
import { formatMessageTimestamp } from "@t3tools/shared/messageTimestamp";
import {
  roomTimeline,
  roomWorkLabels,
  roomWorkSummary,
  roomWorkDetail,
  type RoomWorkGroup,
} from "@t3tools/client-runtime/state/rooms";
import { roomRoleDisplay, roomSenderName } from "@t3tools/client-runtime/state/room-visuals";
import { splitRoomMentions, type Room } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { WorkLogPressable } from "../threads/work-log-layout";
import { RoomGlyph } from "./RoomGlyph";

export function RoomTimeline({ room }: { readonly room: Room }) {
  const gt = useGT();
  const m = useMessages();
  const members = room.members.filter((member) => member.status !== "removed");
  const mentionMembers = members.map((member) => ({
    id: member.id,
    handle: member.role.handle,
    name: roomRoleDisplay(member.role, m).name,
  }));

  return roomTimeline(room).map(({ id, sender, message, blocks }) => {
    if (sender.kind === "system")
      return (
        <AppText key={id} className="self-center text-xs text-foreground-muted">
          {message?.text}
        </AppText>
      );
    if (sender.kind === "human")
      return (
        <View key={id} className="flex-row items-start justify-end gap-2">
          <View className="max-w-[82%] rounded-2xl rounded-tr-sm bg-secondary px-3 py-2">
            <MentionText text={message?.text ?? ""} members={mentionMembers} />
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
          {blocks.map((item) =>
            item.kind === "message" ? (
              <AppText key={item.id} className="text-sm leading-6">
                {item.text}
              </AppText>
            ) : (
              <RoomWork key={item.id} group={item} />
            ),
          )}
          {message && (
            <AppText className="self-start rounded-2xl rounded-tl-sm bg-secondary px-3 py-2 text-sm leading-6">
              {message.text}
            </AppText>
          )}
        </View>
      </View>
    );
  });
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

function RoomWork({ group }: { group: RoomWorkGroup }) {
  const [expanded, setExpanded] = useState(false);
  const m = useMessages();
  return (
    <View>
      <WorkLogPressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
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
          {roomWorkSummary(group, m)}
        </AppText>
        {group.issue && (
          <AppText className="text-xs text-danger-foreground">
            {m(roomWorkLabels[group.issue])}
          </AppText>
        )}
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
          {group.items.map((item) => (
            <AppText
              key={item.id}
              selectable
              className={
                item.status === "failed"
                  ? "text-xs leading-5 text-danger-foreground"
                  : "text-xs leading-5 text-foreground-muted"
              }
            >
              {roomWorkDetail(item, m)}
            </AppText>
          ))}
        </View>
      )}
    </View>
  );
}
