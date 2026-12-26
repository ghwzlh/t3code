import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { RoomId } from "@t3tools/contracts/rooms";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { BackToRoomBanner } from "./BackToRoomBanner";

const environmentId = EnvironmentId.make("env-a");
const threadId = ThreadId.make("thread-member");

describe("BackToRoomBanner", () => {
  it("links back to the room that owns the member thread", async () => {
    await using screen = await render(
      <BackToRoomBanner
        environmentId={environmentId}
        threadId={threadId}
        roomOverride={{
          environmentId,
          roomId: RoomId.make("room-1"),
          title: "Sprint Room",
        }}
      />,
    );
    const banner = screen.container.querySelector("[data-back-to-room]");
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain("Sprint Room");
    expect(banner?.getAttribute("href")).toBe("/env-a/rooms/room-1");
  });

  it("renders nothing for a thread outside a room", async () => {
    await using screen = await render(
      <BackToRoomBanner environmentId={environmentId} threadId={threadId} roomOverride={null} />,
    );
    expect(screen.container.querySelector("[data-back-to-room]")).toBeNull();
  });
});
