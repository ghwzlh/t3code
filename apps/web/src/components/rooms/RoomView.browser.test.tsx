import {
  EnvironmentId,
  ProviderInstanceId,
  RoomId,
  RoomMemberId,
  RoomMessageId,
  ThreadId,
  type Room,
  type RoomMember,
} from "@t3tools/contracts";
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
