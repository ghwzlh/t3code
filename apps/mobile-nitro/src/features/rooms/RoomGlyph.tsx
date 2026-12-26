import { roomAccentHex } from "@t3tools/contracts/rooms";
import { roomGlyphLabel } from "@t3tools/client-runtime/state/room-visuals";
import { Text, View } from "nitro-ui-renderer";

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
      layout={{
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
      }}
      style={{ background: `${accent}29`, cornerRadius: Math.max(6, Math.round(size * 0.28)) }}
    >
      <Text fontSize={Math.max(9, Math.round(size * 0.4))} fontWeight="semibold" color={accent}>
        {roomGlyphLabel(name)}
      </Text>
    </View>
  );
}
