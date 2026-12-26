import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type RoomSummary } from "@t3tools/contracts/rooms";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { RoomsSidebarSection } from "./RoomsSidebarSection";

const environmentId = EnvironmentId.make("env-a");

const summary: RoomSummary = {
  id: "room-1" as RoomSummary["id"],
  projectId: "project",
  title: "Sprint Room",
  status: "active",
  turnsUsed: 3,
  maxTurns: 40,
  updatedAt: "2026-12-13T00:00:00.000Z",
  members: [
    {
      id: "m1" as RoomSummary["members"][number]["id"],
      threadId: "t1" as RoomSummary["members"][number]["threadId"],
      name: "Developer",
      handle: "dev",
      accentColor: "sage",
      providerInstanceId: ProviderInstanceId.make("codex"),
      status: "active",
    },
  ],
};

describe("RoomsSidebarSection", () => {
  it("renders room rows with activity", async () => {
    await using screen = await render(
      <ul>
        <RoomsSidebarSection
          overview={{
            entries: [{ environmentId, summary }],
            isPending: false,
            supported: true,
            failedEnvironmentIds: [],
          }}
          activities={new Map([["env-a:room-1", "working"]])}
        />
      </ul>,
    );
    await expect.element(screen.getByText("Sprint Room")).toBeVisible();
    expect(screen.container.querySelector("[data-room-avatar]")).not.toBeNull();
    expect(screen.container.textContent).toContain("Working");
  });

  it("renders nothing when no environment supports rooms", async () => {
    await using screen = await render(
      <ul>
        <RoomsSidebarSection
          overview={{
            entries: [],
            isPending: false,
            supported: false,
            failedEnvironmentIds: [],
          }}
          activities={new Map()}
        />
      </ul>,
    );
    expect(screen.container.querySelector("[data-rooms-section]")).toBeNull();
  });

  it("shows a retryable error when the room list fails", async () => {
    await using screen = await render(
      <ul>
        <RoomsSidebarSection
          overview={{
            entries: [],
            isPending: false,
            supported: true,
            failedEnvironmentIds: [environmentId],
          }}
          activities={new Map()}
        />
      </ul>,
    );
    await expect.element(screen.getByText("Could not load rooms.")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  it("shows loading while the room list is pending", async () => {
    await using screen = await render(
      <ul>
        <RoomsSidebarSection
          overview={{
            entries: [],
            isPending: true,
            supported: true,
            failedEnvironmentIds: [],
          }}
          activities={new Map()}
        />
      </ul>,
    );
    await expect.element(screen.getByText("Loading rooms…")).toBeVisible();
  });
});
