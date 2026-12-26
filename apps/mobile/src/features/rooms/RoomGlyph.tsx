import { roomAccentHex, type RoomMemberStatus } from "@t3tools/contracts/rooms";
import { roomRoleDisplay, roomGlyphLabel } from "@t3tools/client-runtime/state/room-visuals";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText } from "../../components/ui/AppText";

/** Accent-tinted squircle with a role glyph, matching the web room avatar. */
export function RoomGlyph({
  name,
  accentColor,
  size = 24,
}: {
  readonly name: string;
  readonly accentColor: string;
  readonly size?: number;
}) {
  const accent = roomAccentHex(accentColor);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: Math.max(6, Math.round(size * 0.28)),
        backgroundColor: `${accent}29`,
        borderColor: `${accent}61`,
        borderWidth: 1,
      }}
      className="items-center justify-center"
    >
      <AppText
        className="font-t3-semibold"
        style={{ color: accent, fontSize: Math.max(9, Math.round(size * 0.4)) }}
      >
        {size < 22 ? [...roomGlyphLabel(name)][0] : roomGlyphLabel(name)}
      </AppText>
    </View>
  );
}

export interface RoomGlyphMember {
  readonly id: string;
  readonly name: string;
  readonly handle: string;
  readonly accentColor: string;
  readonly status: RoomMemberStatus;
}

export function RoomGlyphStack({
  members,
  size = 22,
  max = 3,
}: {
  readonly members: ReadonlyArray<RoomGlyphMember>;
  readonly size?: number;
  readonly max?: number;
}) {
  const m = useMessages();
  const shown = members.filter((member) => member.status !== "removed").slice(0, max);
  if (shown.length === 0) return null;
  return (
    <View className="flex-row items-center" accessibilityElementsHidden>
      {shown.map((member, index) => (
        <View
          key={member.id}
          style={{
            marginLeft: index === 0 ? 0 : -Math.round(size * 0.32),
            zIndex: shown.length - index,
          }}
        >
          <RoomGlyph
            name={roomRoleDisplay(member, m).name}
            accentColor={member.accentColor}
            size={size}
          />
        </View>
      ))}
    </View>
  );
}
