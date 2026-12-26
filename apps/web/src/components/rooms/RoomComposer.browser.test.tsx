import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { RoomId, RoomMemberId, type Room } from "@t3tools/contracts/rooms";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { RoomComposer } from "./RoomComposer";

const environmentId = EnvironmentId.make("env-a");
const roomId = RoomId.make("room-1");

const member = {
  id: RoomMemberId.make("m1"),
  roomId,
  threadId: ThreadId.make("thread-dev"),
  role: {
    roleId: "developer" as never,
    name: "Developer",
    handle: "dev",
    description: "",
    instructions: "",
    accentColor: "sage",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "auto" as const,
    interactionMode: "default" as const,
  },
  status: "active" as const,
  generation: 1,
  unreadFrom: 1,
  lastSpokeAt: null,
  createdAt: "2026-12-13T00:00:00.000Z",
};

const room = {
  id: roomId,
  projectId: "project",
  title: "Sprint Room",
  objective: "",
  status: "active",
  epoch: 1,
  turnsUsed: 0,
  maxTurns: 40,
  maxDepth: 12,
  maxTargets: 3,
  unmentionedPolicy: "none",
  members: [member],
  memory: { content: "", version: 0, updatedAt: "2026-12-13T00:00:00.000Z" },
  messages: [],
  nextSequence: 1,
  createdAt: "2026-12-13T00:00:00.000Z",
  updatedAt: "2026-12-13T00:00:00.000Z",
} as Room;

describe("RoomComposer", () => {
  it("inserts a member mention from autocomplete", async () => {
    await using _screen = await render(
      <RoomComposer environmentId={environmentId} room={room} onSend={() => undefined} canPost />,
    );
    await page.getByRole("textbox").fill("@de");
    await expect.element(page.getByRole("option").getByText("Developer")).toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("textbox")).toHaveValue("@dev ");
  });

  it("posts the draft and disables send when the room is paused", async () => {
    const onSend = vi.fn();
    await using _screen = await render(
      <RoomComposer environmentId={environmentId} room={room} onSend={onSend} canPost />,
    );
    await page.getByRole("textbox").fill("Fix it");
    await page.getByRole("button", { name: "Send" }).click();
    expect(onSend).toHaveBeenCalledWith({ text: "Fix it", attachments: [] });

    const onStop = vi.fn();
    await _screen.rerender(
      <RoomComposer
        environmentId={environmentId}
        room={{ ...room, hasWork: true }}
        onSend={onSend}
        onStop={onStop}
        canPost
        canControl
      />,
    );
    await page.getByRole("textbox").fill("Later");
    await userEvent.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledTimes(1);
    await page.getByRole("button", { name: "Stop generation" }).click();
    expect(onStop).toHaveBeenCalledTimes(1);
    await _screen.rerender(
      <RoomComposer
        environmentId={environmentId}
        room={{ ...room, hasWork: false, status: "completed" }}
        onSend={onSend}
        canPost
        canControl
      />,
    );
    await expect.element(page.getByRole("textbox")).toHaveValue("Later");
    await expect.element(page.getByRole("button", { name: "Send" })).toBeEnabled();
    await userEvent.keyboard("{Enter}");
    expect(onSend).toHaveBeenLastCalledWith({ text: "Later", attachments: [] });
    await _screen.rerender(
      <RoomComposer
        environmentId={environmentId}
        room={{ ...room, status: "paused" }}
        onSend={onSend}
        canPost
      />,
    );
    await expect.element(page.getByRole("button", { name: "Send" })).toBeDisabled();
  });
});
