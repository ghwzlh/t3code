import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { roomThreadKey } from "@t3tools/client-runtime/state/room-visuals";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { Pressable } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { roomByMemberThreadKeyAtom } from "../../state/rooms";

/** In a room member's transcript: a way back to the room it belongs to. */
export function RoomMemberThreadBanner({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const room = useAtomValue(roomByMemberThreadKeyAtom).get(roomThreadKey(environmentId, threadId));
  if (room === undefined) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Back to room · ${{ title: room.title }}`}
      onPress={() =>
        navigation.navigate("Room", { environmentId: room.environmentId, roomId: room.roomId })
      }
      className="mx-3 mb-2 mt-2 self-center rounded-full border border-border bg-card px-3 py-1.5 active:opacity-70"
    >
      <AppText className="text-xs text-foreground-muted">
        {gt`Back to room · ${{ title: room.title }}`}
      </AppText>
    </Pressable>
  );
}
