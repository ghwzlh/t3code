import { useState } from "react";
import { formatMessageTimestamp } from "@t3tools/shared/messageTimestamp";
import {
  roomTimeline,
  roomWorkLabels,
  roomWorkSummary,
  roomWorkDetail,
  type RoomWorkGroup,
} from "@t3tools/client-runtime/state/rooms";
import { roomSenderName } from "@t3tools/client-runtime/state/room-visuals";
import type { Room } from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { useMessages } from "../../i18n/messages.ts";
import { useTheme } from "../../ui/theme.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { RoomGlyph } from "./RoomGlyph.tsx";

export function RoomTimeline({ room }: { readonly room: Room }) {
  const m = useMessages();
  const theme = useTheme();
  return roomTimeline(room).map(({ id, sender, blocks, message }) => {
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
          {blocks.map((item) =>
            item.kind === "message" ? (
              <Text key={item.id} fontSize={14} color={theme.foreground} numberOfLines={0}>
                {item.text}
              </Text>
            ) : (
              <RoomWork key={item.id} group={item} />
            ),
          )}
          {message && (
            <Text fontSize={14} color={theme.foreground} numberOfLines={0}>
              {message.text}
            </Text>
          )}
        </View>
        {human && <RoomGlyph name={name} accentColor="mist" size={32} />}
      </View>
    );
  });
}

function RoomWork({ group }: { group: RoomWorkGroup }) {
  const [expanded, setExpanded] = useState(false);
  const m = useMessages();
  const theme = useTheme();
  return (
    <View layout={{ alignSelf: "stretch", gap: 4 }}>
      <Pressable
        onPress={() => setExpanded(!expanded)}
        layout={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40 }}
      >
        <Icon name={group.toolCount ? "hammer" : "brain"} size={15} color={theme.iconSubtle} />
        <Text fontSize={14} color={theme.muted} layout={{ flex: 1 }} numberOfLines={0}>
          {roomWorkSummary(group, m)}
        </Text>
        {group.issue && (
          <Text fontSize={12} color={theme.danger}>
            {m(roomWorkLabels[group.issue])}
          </Text>
        )}
        <Text fontSize={12} color={theme.muted}>
          {formatMessageTimestamp(group.createdAt)}
        </Text>
        <Icon name={expanded ? "chevron.down" : "chevron.right"} size={12} color={theme.chevron} />
      </Pressable>
      {expanded && (
        <View layout={{ paddingLeft: 16, gap: 6 }}>
          {group.items.map((item) => (
            <Text
              key={item.id}
              fontSize={13}
              color={item.status === "failed" ? theme.danger : theme.muted}
              numberOfLines={0}
            >
              {roomWorkDetail(item, m)}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}
