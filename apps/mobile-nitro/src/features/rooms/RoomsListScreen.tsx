import { useAtomValue } from "@effect/atom-react";
import { roomStatusLabels, roomTurnCount } from "@t3tools/client-runtime/state/rooms";
import {
  roomRoleDisplay,
  type RoomMemberActivity,
} from "@t3tools/client-runtime/state/room-visuals";
import { msg } from "gt-i18n";
import { Text, View } from "nitro-ui-renderer";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";

import { useMessages } from "../../i18n/messages.ts";
import type { TabStackRoutes } from "../../routes.ts";
import { roomActivityByRoomAtom, roomOverviewAtom } from "../../state/rooms.ts";
import { roomOverviewKey } from "../../state/roomsOverview.ts";
import { Button } from "../../ui/Button.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { RoomGlyph } from "./RoomGlyph.tsx";

const ACTIVITY_COLOR: Readonly<Record<RoomMemberActivity, string>> = {
  "needs-you": "#f59e0b",
  working: "#0ea5e9",
  failed: "#ef4444",
  muted: "#9ca3af80",
  idle: "#9ca3af",
};

/** The Rooms tab: every connected environment's rooms, newest first. */
export function RoomsListScreen() {
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<TabStackRoutes>>();
  const overview = useAtomValue(roomOverviewAtom);
  const activities = useAtomValue(roomActivityByRoomAtom);
  const createEnvironmentId = overview.entries[0]?.environmentId ?? overview.environmentIds[0];

  return (
    <ScrollPage gap={12} paddingHorizontal={16} paddingTop={16} paddingBottom={24}>
      <View
        layout={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <Text fontSize={20} fontWeight="semibold" color={theme.foreground}>
          {m(msg("Rooms"))}
        </Text>
        {createEnvironmentId === undefined ? null : (
          <Button
            compact
            icon="plus"
            label={m(msg("New room"))}
            onPress={() => navigation.push("RoomCreate", { environmentId: createEnvironmentId })}
          />
        )}
      </View>

      {overview.entries.length === 0 ? (
        <Text fontSize={14} color={theme.muted}>
          {m(msg("Create a room to give a team one objective."))}
        </Text>
      ) : (
        overview.entries.map((entry) => {
          const summary = entry.summary;
          const activity =
            activities.get(roomOverviewKey(entry.environmentId, summary.id)) ?? "idle";
          const members = summary.members
            .filter((member) => member.status !== "removed")
            .slice(0, 3);
          return (
            <Pressable
              key={`${entry.environmentId}:${summary.id}`}
              onPress={() =>
                navigation.push("Room", { environmentId: entry.environmentId, roomId: summary.id })
              }
              layout={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                padding: 12,
              }}
              style={{ background: theme.card }}
            >
              <View layout={{ flexDirection: "row", alignItems: "center" }}>
                {members.map((member, index) => (
                  <View key={member.id} layout={{ marginLeft: index === 0 ? 0 : -8 }}>
                    <RoomGlyph
                      name={roomRoleDisplay(member, m).name}
                      accentColor={member.accentColor}
                      size={22}
                    />
                  </View>
                ))}
              </View>
              <View layout={{ flex: 1 }}>
                <Text fontSize={15} fontWeight="medium" color={theme.foreground}>
                  {summary.title}
                </Text>
                <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <View
                    layout={{ width: 6, height: 6 }}
                    style={{ background: ACTIVITY_COLOR[activity], cornerRadius: 3 }}
                  />
                  <Text fontSize={12} color={theme.muted}>
                    {activity === "needs-you"
                      ? m(msg("Needs you"))
                      : activity === "working"
                        ? m(msg("Working"))
                        : m(roomStatusLabels[summary.status])}
                  </Text>
                </View>
              </View>
              <Text fontSize={12} color={theme.muted}>
                {roomTurnCount(summary)}
              </Text>
            </Pressable>
          );
        })
      )}
    </ScrollPage>
  );
}
