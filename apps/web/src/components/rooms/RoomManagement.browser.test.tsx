import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { RoomId, RoomMemberId, RoomRoleId, type Room } from "@t3tools/contracts/rooms";
import { page } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { RoomDeleteDialog } from "./RoomDeleteDialog";
import { RoomMemoryDialog } from "./RoomMemoryDialog";
import { RoomSettingsDialog } from "./RoomSettingsDialog";

function pressButton(name: string) {
  const button = [...document.querySelectorAll("button")].find(
    (candidate) =>
      candidate.getAttribute("aria-label") === name || candidate.textContent?.trim() === name,
  );
  if (button === undefined) throw new Error(`button not found: ${name}`);
  button.click();
}

const environmentId = EnvironmentId.make("env-a");
const roomId = RoomId.make("room-1");

const member = {
  id: RoomMemberId.make("m1"),
  roomId,
  threadId: ThreadId.make("thread-dev"),
  role: {
    roleId: RoomRoleId.make("developer"),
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
  objective: "Ship it",
  status: "active",
  epoch: 1,
  turnsUsed: 1,
  maxTurns: 40,
  maxDepth: 12,
  maxTargets: 3,
  unmentionedPolicy: "none",
  members: [member],
  memory: { content: "Tests use pnpm.", version: 1, updatedAt: "2026-12-13T00:00:00.000Z" },
  messages: [],
  nextSequence: 1,
  createdAt: "2026-12-13T00:00:00.000Z",
  updatedAt: "2026-12-13T00:00:00.000Z",
} as Room;

describe("RoomMemoryDialog", () => {
  it("saves with the current expected version and flags a stale draft", async () => {
    const onSave = vi.fn();
    await using screen = await render(
      <RoomMemoryDialog
        environmentId={environmentId}
        room={room}
        open
        onOpenChange={() => undefined}
        onSave={onSave}
      />,
    );
    const textarea = page.getByRole("textbox", { name: "Shared memory" });
    await textarea.fill("Tests use pnpm and node.");
    pressButton("Save memory");
    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        content: "Tests use pnpm and node.",
        expectedVersion: 1,
      }),
    );

    await screen.rerender(
      <RoomMemoryDialog
        environmentId={environmentId}
        room={{ ...room, memory: { ...room.memory, version: 2 } }}
        open
        onOpenChange={() => undefined}
        onSave={onSave}
      />,
    );
    await expect.element(page.getByText(/memory changed/i)).toBeVisible();
  });
});

describe("RoomSettingsDialog", () => {
  it("updates the title and mutes a member", async () => {
    const onUpdate = vi.fn();
    const onMemberAction = vi.fn();
    const onDelete = vi.fn();
    await using _screen = await render(
      <RoomSettingsDialog
        environmentId={environmentId}
        room={room}
        open
        onOpenChange={() => undefined}
        onUpdate={onUpdate}
        onMemberAction={onMemberAction}
        onDelete={onDelete}
        canManage
      />,
    );
    await page.getByRole("textbox", { name: "Room title" }).fill("Renamed room");
    pressButton("Save settings");
    await vi.waitFor(() =>
      expect(onUpdate).toHaveBeenCalledWith({ roomId, title: "Renamed room" }),
    );

    pressButton("Mute Developer");
    await vi.waitFor(() =>
      expect(onMemberAction).toHaveBeenCalledWith({ memberId: "m1", action: "mute" }),
    );

    await page.getByRole("button", { name: "Delete room" }).click();
    await vi.waitFor(() => expect(onDelete).toHaveBeenCalled());
  });
});

describe("RoomDeleteDialog", () => {
  it("confirms before deleting the room", async () => {
    const onDelete = vi.fn();
    const onDeleted = vi.fn();
    const onOpenChange = vi.fn();
    await using _screen = await render(
      <RoomDeleteDialog
        environmentId={environmentId}
        roomId={roomId}
        open
        onOpenChange={onOpenChange}
        onDelete={onDelete}
        onDeleted={onDeleted}
        canDelete
      />,
    );
    await expect
      .element(page.getByText(/permanently deletes the room, its messages/i))
      .toBeVisible();
    pressButton("Delete room");
    await vi.waitFor(() => expect(onDelete).toHaveBeenCalled());
    await vi.waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
