import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  RoomId,
  RoomMemberId,
  RoomMessageId,
  type Room,
  type RoomMember,
} from "@t3tools/contracts/rooms";
import "~/index.css";
import { page } from "vite-plus/test/browser";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { RoomView } from "./RoomView";

const environmentId = EnvironmentId.make("env-a");
const roomId = RoomId.make("room-1");

const member: RoomMember = {
  id: RoomMemberId.make("m1"),
  roomId,
  threadId: ThreadId.make("thread-dev"),
  role: {
    roleId: "developer" as RoomMember["role"]["roleId"],
    name: "Developer",
    handle: "dev",
    description: "Implements the change.",
    instructions: "Implement.",
    accentColor: "sage",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "auto",
    interactionMode: "default",
  },
  status: "active",
  generation: 1,
  unreadFrom: 1,
  lastSpokeAt: "2026-12-13T00:01:00.000Z",
  createdAt: "2026-12-13T00:00:00.000Z",
};

const room = {
  id: roomId,
  projectId: "project",
  title: "Sprint Room",
  objective: "Ship the change",
  status: "active",
  epoch: 1,
  turnsUsed: 3,
  maxTurns: 0,
  maxDepth: 12,
  maxTargets: 3,
  unmentionedPolicy: "last_speaker",
  members: [member],
  memory: { content: "", version: 2, updatedAt: "2026-12-13T00:00:00.000Z" },
  messages: [
    {
      id: RoomMessageId.make("msg-1"),
      roomId,
      sequence: 1,
      sender: { kind: "human" },
      text: "@dev please fix",
      sourceMessageIds: [],
      depth: 0,
      createdAt: "2026-12-13T00:00:30.000Z",
    },
    {
      id: RoomMessageId.make("msg-2"),
      roomId,
      sequence: 2,
      sender: { kind: "agent", memberId: member.id, memberName: "Developer" },
      text: "Done. The fix is in place.",
      sourceThreadId: member.threadId,
      sourceRunId: "run-1",
      sourceMessageIds: [],
      depth: 1,
      createdAt: "2026-12-13T00:01:00.000Z",
    },
    {
      id: RoomMessageId.make("msg-3"),
      roomId,
      sequence: 3,
      sender: { kind: "system" },
      text: "Room paused.",
      sourceMessageIds: [],
      depth: 0,
      createdAt: "2026-12-13T00:02:00.000Z",
    },
  ],
  nextSequence: 4,
  createdAt: "2026-12-13T00:00:00.000Z",
  updatedAt: "2026-12-13T00:02:00.000Z",
} as Room;

describe("RoomView", () => {
  it("shows real receipts, opens collaboration tabs, and prepares a retry without sending", async () => {
    const id = room.messages[1]!.id;
    const current: Room = {
      ...room,
      activities: [],
      tasks: [],
      runs: [
        {
          id: "job",
          memberId: member.id,
          runId: "stopped",
          status: "interrupted",
          throughSequence: 2,
          sourceMessageIds: [id],
          tools: 489,
          failures: 26,
          removed: 0,
          recheck: false,
          startedAt: room.createdAt,
          updatedAt: room.updatedAt,
        },
      ],
      receipts: [
        {
          messageId: id,
          ordinal: 0,
          kind: "assign",
          task: "Check output",
          handle: "dev",
          status: "interrupted",
          deliveryId: "job",
        },
      ],
    };
    await using screen = await render(
      <RoomView
        environmentId={environmentId}
        roomId={roomId}
        roomOverride={current}
        statusesOverride={new Map()}
      />,
    );
    await expect.element(screen.getByText("Check output", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /489.*26/ })).toBeVisible();
    await page.getByRole("button", { name: "Collaboration", exact: true }).click();
    await page.getByRole("button", { name: "Activity", exact: true }).click();
    expect(screen.container.querySelector("aside")?.textContent).toContain("489");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Continue unfinished work" }).click();
    await expect
      .element(page.getByRole("textbox", { name: "Room message" }))
      .toHaveValue("@dev Continue unfinished work #2 Check output");
  });
  it("shows work inline with published replies and quotes without waking an agent", async () => {
    const peer = { ...member, id: RoomMemberId.make("m2"), threadId: ThreadId.make("peer") };
    const memberSender = room.messages[1]!.sender;
    const current = {
      ...room,
      members: [member, peer],
      hasWork: true,
      coordinatorId: member.id,
      runs: [
        {
          id: "delivery-2",
          memberId: member.id,
          runId: "run-2",
          throughSequence: 3,
          sourceMessageIds: [room.messages[2]!.id],
          status: "accepted",
          startedAt: room.createdAt,
          updatedAt: room.updatedAt,
          tools: 1,
          thoughts: 1,
          failures: 1,
          removed: 0,
          recheck: false,
        },
      ],
      tasks: [{ memberId: member.id, runId: "run-2", throughSequence: 3, pending: 2 }],
      messages: [
        room.messages[0]!,
        { ...room.messages[1]!, sourceMessageIds: [room.messages[0]!.id] },
        {
          ...room.messages[1]!,
          id: RoomMessageId.make("msg-3"),
          sequence: 3,
          sourceRunId: "slow",
          sourceThreadId: peer.threadId,
          text: "Independent verification finished.",
          sourceMessageIds: [room.messages[0]!.id],
          sender: { ...memberSender, memberId: peer.id },
        },
      ],
      activities: [
        {
          id: "failed-command",
          memberId: member.id,
          kind: "tool" as const,
          text: `"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'Get-Content file.ps1'`,
          itemType: "command_execution" as const,
          status: "failed" as const,
          afterSequence: 3,
          runId: "run-2",
          createdAt: room.createdAt,
        },
        {
          id: "thought",
          memberId: member.id,
          kind: "reasoning" as const,
          text: "**Checking pending task IDs**",
          status: "completed" as const,
          afterSequence: 3,
          runId: "run-2",
          createdAt: room.createdAt,
        },
        {
          id: "a",
          memberId: peer.id,
          kind: "message" as const,
          text: "Intermediate update",
          status: "completed" as const,
          afterSequence: 1,
          runId: "slow",
          createdAt: room.createdAt,
        },
      ],
    };
    const view = (snapshot: Room) => (
      <RoomView
        environmentId={environmentId}
        roomId={roomId}
        roomOverride={snapshot}
        statusesOverride={new Map()}
      />
    );
    await using screen = await render(view(current));
    await expect.element(screen.getByText("Independent verification finished.")).toBeVisible();
    const list = screen.container.querySelector("[data-room-timeline]")!;
    expect(list.firstElementChild!.hasAttribute("data-room-human-message")).toBe(true);
    const task = list.lastElementChild!;
    expect(task.hasAttribute("data-room-agent-message")).toBe(true);
    expect(task.querySelector(".text-destructive")).toBeNull();
    await page.getByRole("button", { name: /1 command/i }).click();
    expect(task.querySelector("[data-room-tool]")?.textContent).toContain("Failed");
    expect(task.textContent).toContain("Get-Content file.ps1");
    expect(task.textContent).not.toContain("powershell.exe");
    expect(task.querySelector("[data-room-reasoning]")?.textContent).toContain(
      "Checking pending task IDs",
    );
    expect(list.textContent).toContain("New messages during this task · 1");
    expect(list.textContent).toContain("Queued · 2");
    expect(list.textContent).not.toContain("Intermediate update");
    const finished = {
      ...current,
      runs: [{ ...current.runs[0]!, status: "completed", tools: 2 }],
      tasks: [],
      hasWork: false,
      nextSequence: 5,
      messages: [
        ...current.messages,
        {
          ...room.messages[1]!,
          id: RoomMessageId.make("msg-4"),
          sequence: 4,
          sourceRunId: "run-2",
          throughSequence: 3,
          sourceMessageIds: [current.messages[2]!.id],
          text: "Verification reviewed.",
        },
      ],
      activities: [
        ...current.activities,
        {
          ...current.activities[0]!,
          id: "edit",
          kind: "tool" as const,
          itemType: "file_change" as const,
          changedFiles: ["file.ps1", "src/file.ps1"],
          text: "file.ps1",
          status: "completed" as const,
        },
      ],
    };
    await screen.rerender(view(finished));
    expect(list.lastElementChild).toBe(task);
    expect(task.textContent).toContain("Verification reviewed.");
    expect(task.querySelector("[data-room-work]")?.getAttribute("aria-expanded")).toBe("true");
    expect(task.querySelector("[data-room-work]")?.textContent).toMatch(/1 command.*2 files/i);
    expect(
      Array.from(
        task.querySelectorAll("[data-room-tool], [data-room-reasoning]"),
        (row) => row.textContent,
      ),
    ).toEqual([
      expect.stringContaining("Get-Content"),
      expect.stringContaining("Checking pending task IDs"),
      expect.stringContaining("file.ps1"),
    ]);
    await page.getByRole("button", { name: "Reply to this response" }).nth(2).click();
    await expect.element(page.getByRole("textbox", { name: "Room message" })).toHaveValue("");
    await expect.element(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect
      .element(page.getByRole("button", { name: "Cancel", exact: true }))
      .not.toBeInTheDocument();
  });
  it("renders the header, member strip, and message rows", async () => {
    await using screen = await render(
      <RoomView
        environmentId={environmentId}
        roomId={roomId}
        roomOverride={room}
        statusesOverride={new Map()}
      />,
    );
    await expect.element(screen.getByText("Sprint Room")).toBeVisible();
    await expect.element(screen.getByText(/Idle · 3 turns/u)).toBeVisible();
    expect(screen.container.querySelector("[data-room-member-pill]")).not.toBeNull();
    expect(screen.container.textContent).toContain("Developer");
    await expect.element(screen.getByText("@Developer")).toBeVisible();
    await expect.element(screen.getByText("Done. The fix is in place.")).toBeVisible();
    await expect.element(screen.getByText("Room paused.")).toBeVisible();
  });

  it("shows the objective and an empty hint before the first message", async () => {
    await using screen = await render(
      <RoomView
        environmentId={environmentId}
        roomId={roomId}
        roomOverride={{ ...room, messages: [] }}
        statusesOverride={new Map()}
      />,
    );
    await expect.element(screen.getByText("Ship the change")).toBeVisible();
    await expect.element(screen.getByText(/mentioning a member/i)).toBeVisible();
  });
});
