import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type RoomSummaryMember } from "@t3tools/contracts/rooms";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { RoomAvatar, RoomAvatarStack } from "./RoomAvatar";

const member = (id: string, name: string, handle: string): RoomSummaryMember => ({
  id: id as RoomSummaryMember["id"],
  threadId: `thread-${id}` as RoomSummaryMember["threadId"],
  name,
  handle,
  accentColor: "sage",
  providerInstanceId: ProviderInstanceId.make("codex"),
  status: "active",
});

describe("RoomAvatar", () => {
  it("renders the glyph and accent", async () => {
    await using screen = await render(
      <RoomAvatar
        name="Developer"
        handle="custom-dev"
        accentColor="sage"
        providerInstanceId={ProviderInstanceId.make("codex")}
        size={28}
      />,
    );
    await expect.element(screen.getByText("D")).toBeVisible();
    expect(
      screen.container.querySelector("[data-room-avatar]")?.getAttribute("data-room-accent"),
    ).toBe("sage");
  });

  it("caps the stack at three avatars", async () => {
    await using screen = await render(
      <RoomAvatarStack
        members={[
          member("a", "Alpha", "alpha"),
          member("b", "Beta", "beta"),
          member("c", "Gamma", "gamma"),
          member("d", "Delta", "delta"),
        ]}
      />,
    );
    expect(screen.container.querySelectorAll("[data-room-avatar]")).toHaveLength(3);
  });
});
