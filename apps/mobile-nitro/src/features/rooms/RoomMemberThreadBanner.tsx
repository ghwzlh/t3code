import { useAtomValue } from "@effect/atom-react";
import { roomThreadKey } from "@t3tools/client-runtime/state/room-visuals";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-i18n";
import { Text } from "nitro-ui-renderer";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { roomByMemberThreadKeyAtom } from "../../state/rooms.ts";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

/** In a room member's transcript: a way back to the room it belongs to. */
export function RoomMemberThreadBanner({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const m = useMessages();
  const theme = useTheme();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const room = useAtomValue(roomByMemberThreadKeyAtom).get(roomThreadKey(environmentId, threadId));
  if (room === undefined) return null;
  return (
    <Pressable
      onPress={() =>
        navigation.push("Room", { environmentId: room.environmentId, roomId: room.roomId })
      }
    >
      <Text
        fontSize={12}
        color={theme.muted}
        layout={{
          alignSelf: "center",
          paddingHorizontal: 12,
          paddingVertical: 6,
          marginTop: 8,
          marginBottom: 4,
        }}
        style={{ background: theme.card, cornerRadius: 999 }}
      >
        {m(msg`Back to room · ${{ title: room.title }}`)}
      </Text>
    </Pressable>
  );
}
