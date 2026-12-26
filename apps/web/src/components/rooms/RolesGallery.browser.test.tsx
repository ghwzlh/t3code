import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { RoomRoleId, type RoomRole } from "@t3tools/contracts/rooms";
import { page } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { RolesGallery } from "./RolesGallery";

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
  description: "Builds the change.",
  instructions: "",
  accentColor: "sage",
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "auto",
  interactionMode: "default",
  builtIn: false,
  createdAt: "2026-12-13T00:00:00.000Z",
  updatedAt: "2026-12-13T00:00:00.000Z",
} as RoomRole;

describe("RolesGallery", () => {
  it("shows roles, opens the editor, and offers missing starter roles", async () => {
    const onEdit = vi.fn();
    const onInstallStarters = vi.fn();
    await using _screen = await render(
      <RolesGallery
        environmentId={environmentId}
        roles={[developer]}
        onEdit={onEdit}
        onInstallStarters={onInstallStarters}
        canManage
      />,
    );
    await expect.element(page.getByText("Developer")).toBeVisible();
    pressButton("Edit Developer");
    expect(onEdit).toHaveBeenCalledWith(developer);
    pressButton("Add starter roles");
    expect(onInstallStarters).toHaveBeenCalled();
  });
});
