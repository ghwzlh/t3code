import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { roomStatusLabels, roomTurnCount } from "@t3tools/client-runtime/state/rooms";
import type { RoomMemberActivity } from "@t3tools/client-runtime/state/room-visuals";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { roomActivityByRoomAtom, roomOverviewAtom } from "../../state/rooms";
import { roomOverviewKey } from "../../state/roomsOverview";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { RoomGlyphStack } from "./RoomGlyph";

const ACTIVITY_DOT_COLOR: Readonly<Record<RoomMemberActivity, string>> = {
  "needs-you": "#f59e0b",
  working: "#0ea5e9",
  failed: "#ef4444",
  muted: "#9ca3af80",
  idle: "#9ca3af",
};

function ActivityDot({ activity }: { readonly activity: RoomMemberActivity }) {
  return (
    <View
      accessibilityElementsHidden
      style={{
        width: 6,
        height: 6,
        borderRadius: 3,
        backgroundColor: ACTIVITY_DOT_COLOR[activity],
      }}
    />
  );
}

/** The Rooms tab: every environment's rooms, newest first, grouped by environment. */
export function RoomsScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const overview = useAtomValue(roomOverviewAtom);
  const activities = useAtomValue(roomActivityByRoomAtom);
  const environments = useWorkspaceEnvironments();
  const capable = environments.filter((environment) =>
    overview.environmentIds.includes(environment.environmentId),
  );
  const createEnvironmentId = overview.entries[0]?.environmentId ?? capable[0]?.environmentId;
  const showEnvironmentLabels =
    new Set(overview.entries.map((entry) => entry.environmentId)).size > 1;

  return (
    <ScrollView
      className="flex-1 bg-screen"
      contentContainerClassName="gap-4 p-4"
      contentInsetAdjustmentBehavior="automatic"
    >
      <View className="flex-row items-center justify-between gap-3">
        <AppText className="text-lg font-t3-semibold">{gt`Rooms`}</AppText>
        {createEnvironmentId === undefined ? null : (
          <Button
            size="compact"
            label={gt`New room`}
            icon="plus"
            onPress={() =>
              navigation.navigate("RoomCreate", { environmentId: createEnvironmentId })
            }
          />
        )}
      </View>

      {overview.entries.length === 0 ? (
        <View className="items-center gap-2 rounded-xl border border-dashed border-border p-6">
          <AppText className="text-center text-foreground-muted">
            {gt`Create a room to give a team one objective.`}
          </AppText>
        </View>
      ) : (
        capable.map((environment) => {
          const entries = overview.entries.filter(
            (entry) => entry.environmentId === environment.environmentId,
          );
          if (entries.length === 0) return null;
          return (
            <View key={environment.environmentId} className="gap-2">
              {showEnvironmentLabels ? (
                <AppText className="px-1 text-xs font-t3-semibold uppercase text-foreground-muted">
                  {environment.environmentLabel}
                </AppText>
              ) : null}
              {entries.map((entry) => {
                const summary = entry.summary;
                const activity =
                  activities.get(roomOverviewKey(entry.environmentId, summary.id)) ?? "idle";
                const statusText =
                  activity === "needs-you"
                    ? gt`Needs you`
                    : activity === "working"
                      ? gt`Working`
                      : activity === "failed"
                        ? gt`Failed`
                        : m(roomStatusLabels[summary.status]);
                return (
                  <Pressable
                    key={summary.id}
                    accessibilityRole="button"
                    accessibilityLabel={summary.title}
                    onPress={() =>
                      navigation.navigate("Room", {
                        environmentId: entry.environmentId,
                        roomId: summary.id,
                      })
                    }
                    className="flex-row items-center gap-3 rounded-xl border border-border bg-card px-3 py-3 active:opacity-70"
                  >
                    <RoomGlyphStack members={summary.members} />
                    <View className="min-w-0 flex-1 gap-0.5">
                      <AppText className="font-t3-medium" numberOfLines={1}>
                        {summary.title}
                      </AppText>
                      <View className="flex-row items-center gap-1.5">
                        <ActivityDot activity={activity} />
                        <AppText className="text-xs text-foreground-muted">{statusText}</AppText>
                      </View>
                    </View>
                    <AppText className="text-xs text-foreground-muted">
                      {roomTurnCount(summary)}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          );
        })
      )}
    </ScrollView>
  );
}
