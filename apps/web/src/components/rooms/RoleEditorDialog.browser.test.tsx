import { ROOM_STARTER_ROLES } from "@t3tools/client-runtime/state/room-visuals";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { RoomRoleId, type RoomRole } from "@t3tools/contracts/rooms";
import { page } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { RoleEditorDialog } from "./RoleEditorDialog";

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
const role = {
  id: RoomRoleId.make("developer"),
  name: "Developer",
  handle: "dev",
  description: "Builds the change.",
  instructions: "Read the code before editing.",
  accentColor: "sage",
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "auto",
  interactionMode: "default",
  builtIn: false,
  createdAt: "2026-12-13T00:00:00.000Z",
  updatedAt: "2026-12-13T00:00:00.000Z",
} as RoomRole;

const providers = [
  {
    instanceId: ProviderInstanceId.make("codex"),
    models: [{ slug: "gpt-5.4", name: "GPT-5.4" }],
  },
];

describe("RoleEditorDialog", () => {
  it("previews edits live and saves the role", async () => {
    const onSave = vi.fn();
    await using _screen = await render(
      <RoleEditorDialog
        environmentId={environmentId}
        open
        role={role}
        providers={providers}
        onOpenChange={() => undefined}
        onSave={onSave}
        canSave
      />,
    );
    await page.getByRole("textbox", { name: "Name" }).fill("Planner");
    await expect.element(page.getByText("Planner", { exact: true })).toBeVisible();
    pressButton("Save role");
    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ roleId: "developer", name: "Planner", handle: "dev" }),
      ),
    );
  });

  it("shows starter fields in Chinese and preserves their source copy on save", async () => {
    const onSave = vi.fn();
    const starter = { ...role, ...ROOM_STARTER_ROLES[0]! };
    await using _screen = await render(
      <RoleEditorDialog
        environmentId={environmentId}
        open
        role={starter}
        providers={providers}
        onOpenChange={() => undefined}
        onSave={onSave}
        canSave
      />,
      { locale: "zh" },
    );

    await expect.element(page.getByRole("textbox", { name: "名称" })).toHaveValue("开发者");
    await expect
      .element(page.getByRole("textbox", { name: "描述" }))
      .toHaveValue("按需实现功能，说明改动和验证结果。");
    pressButton("保存角色");
    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          name: starter.name,
          description: starter.description,
        }),
      ),
    );
  });
});
