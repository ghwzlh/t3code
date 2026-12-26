import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { RoomRoleId, type RoomRole } from "@t3tools/contracts/rooms";
import { page } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { CreateRoomDialog } from "./CreateRoomDialog";

function pressButton(name: string) {
  const button = [...document.querySelectorAll("button")].find(
    (candidate) =>
      candidate.getAttribute("aria-label") === name ||
      candidate.textContent?.trim() === name ||
      candidate.textContent?.includes(name),
  );
  if (button === undefined) throw new Error(`button not found: ${name}`);
  button.click();
}

const environmentId = EnvironmentId.make("env-a");
const developer = {
  id: RoomRoleId.make("developer"),
  name: "Developer",
  handle: "dev",
  description: "",
  instructions: "",
  accentColor: "sage",
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "auto",
  interactionMode: "default",
  builtIn: true,
  createdAt: "2026-12-13T00:00:00.000Z",
  updatedAt: "2026-12-13T00:00:00.000Z",
} as RoomRole;

describe("CreateRoomDialog", () => {
  it("creates a room with the picked project and roles", async () => {
    const onCreate = vi.fn();
    await using _screen = await render(
      <CreateRoomDialog
        environmentId={environmentId}
        open
        onOpenChange={() => undefined}
        roles={[developer]}
        projects={[{ id: "project-1", title: "Repo" }]}
        onCreate={onCreate}
        canCreate
      />,
    );
    await page.getByRole("textbox", { name: "Room title" }).fill("New room");
    await page.getByRole("textbox", { name: "Objective" }).fill("Ship it");
    pressButton("Developer");
    await expect.element(page.getByRole("button", { name: "Create room" })).toBeEnabled();
    pressButton("Create room");

    await vi.waitFor(() =>
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: "project-1",
          title: "New room",
          objective: "Ship it",
          members: [{ roleId: "developer" }],
        }),
      ),
    );
  });

  it("keeps create disabled without a title and role", async () => {
    await using _screen = await render(
      <CreateRoomDialog
        environmentId={environmentId}
        open
        onOpenChange={() => undefined}
        roles={[developer]}
        projects={[{ id: "project-1", title: "Repo" }]}
        onCreate={() => undefined}
        canCreate
      />,
    );
    await expect.element(page.getByRole("button", { name: "Create room" })).toBeDisabled();
  });
});
