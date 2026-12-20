import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  decideRoomRouting,
  isRoomMemberThreadId,
  parseRoomMentions,
  ROOM_ACCENT_COLORS,
  roomAccentHex,
  RoomId,
  RoomSummary,
  ROOM_DEFAULT_MAX_DEPTH,
  ROOM_DEFAULT_MAX_TURNS,
  ROOM_MAX_TARGETS,
  roomMemberThreadId,
  splitRoomMentions,
  type RoomMentionMember,
} from "./rooms.ts";

const decodeRoomSummary = Schema.decodeSync(RoomSummary);

const members: ReadonlyArray<RoomMentionMember> = [
  { id: "dev", threadId: "thread-dev", name: "Developer", handle: "dev", status: "active" },
  { id: "test", threadId: "thread-test", name: "Tester", handle: "test", status: "active" },
  {
    id: "design",
    threadId: "thread-design",
    name: "Designer",
    handle: "design",
    status: "active",
  },
  { id: "muted", threadId: "thread-muted", name: "Muted", handle: "muted", status: "muted" },
];

const routing = (input: Partial<Parameters<typeof decideRoomRouting>[0]> = {}) =>
  decideRoomRouting({
    sender: "member",
    status: "active",
    turnsUsed: 1,
    maxTurns: ROOM_DEFAULT_MAX_TURNS,
    depth: 1,
    maxDepth: ROOM_DEFAULT_MAX_DEPTH,
    mentionedIds: [],
    mentionAll: false,
    unmentionedPolicy: "none",
    activeMemberIds: ["dev", "test", "design"],
    maxTargets: ROOM_MAX_TARGETS,
    ...input,
  });

describe("room mention parsing", () => {
  it("only dispatches explicit agent assignments and ignores quoted recipients", () => {
    const agent = { kind: "agent", memberId: "dev" } as const;
    const text = "Thanks @design\n> /assign @design check\n/assign @test verify @design's work";
    expect(parseRoomMentions(text, members, agent).targets).toEqual(["test"]);
    expect(
      parseRoomMentions("> ＠all @design\n@test check", members, { kind: "human" }),
    ).toMatchObject({ targets: ["test"], mentionAll: false });
  });

  it("matches the longest handle once and ignores the sender", () => {
    const developers = [
      ...members,
      { ...members[0]!, id: "developer", handle: "developer", threadId: "thread-developer" },
    ];
    expect(parseRoomMentions("@developer", developers, { kind: "human" }).targets).toEqual([
      "developer",
    ]);
    expect(parseRoomMentions("@dev", developers, { kind: "human" }).targets).toEqual(["dev"]);
    expect(parseRoomMentions("@developer @dev @test", members, { kind: "human" })).toEqual({
      targets: ["dev", "test"],
      mentionAll: false,
      noReply: false,
    });
    expect(parseRoomMentions("@dev", members, { kind: "agent", memberId: "dev" })).toEqual({
      targets: [],
      mentionAll: false,
      noReply: false,
    });
  });

  it("ignores mentions in fenced and inline code, email addresses, and package scopes", () => {
    const text = [
      "```",
      "@test please run",
      "```",
      "`@design`",
      "mail me@dev.example",
      "install @scope/pkg",
      "real @test",
    ].join("\n");
    expect(parseRoomMentions(text, members, { kind: "human" }).targets).toEqual(["test"]);
  });

  it("supports Unicode at-sign and the human-only @all directive", () => {
    expect(parseRoomMentions("＠test", members, { kind: "human" }).targets).toEqual(["test"]);
    expect(parseRoomMentions("@all", members, { kind: "human" })).toMatchObject({
      mentionAll: true,
      targets: [],
    });
    expect(parseRoomMentions("@all", members, { kind: "agent", memberId: "dev" }).mentionAll).toBe(
      false,
    );
  });

  it("recognizes the no-reply sentinel and never wakes muted members", () => {
    expect(parseRoomMentions(" [[NO_REPLY]] ", members, { kind: "agent" }).noReply).toBe(true);
    expect(parseRoomMentions("@muted", members, { kind: "human" }).targets).toEqual([]);
  });
});

describe("room mention rendering", () => {
  const renderMembers = [
    { id: "dev", name: "Developer", handle: "dev" },
    { id: "design", name: "Designer", handle: "design" },
  ];

  it("renders prose mentions and longest handles", () => {
    expect(splitRoomMentions("@design fix it, @dev review", renderMembers)).toEqual([
      { kind: "mention", target: "design", label: "Designer" },
      { kind: "text", text: " fix it, " },
      { kind: "mention", target: "dev", label: "Developer" },
      { kind: "text", text: " review" },
    ]);
  });

  it("ignores fenced code, inline code, emails and package scopes", () => {
    const text = ["```", "@design please", "```", "`@dev`", "a@dev.com", "@scope/dev"].join("\n");
    expect(splitRoomMentions(text, renderMembers)).toEqual([{ kind: "text", text }]);
  });

  it("renders @all and @所有人 as mentions", () => {
    expect(splitRoomMentions("@all and @所有人", renderMembers)).toEqual([
      { kind: "mention", target: "all", label: "@all" },
      { kind: "text", text: " and " },
      { kind: "mention", target: "all", label: "@所有人" },
    ]);
  });

  it("keeps unknown handles as text and handles Unicode at-sign", () => {
    expect(splitRoomMentions("＠dev ping @nobody", renderMembers)).toEqual([
      { kind: "mention", target: "dev", label: "Developer" },
      { kind: "text", text: " ping @nobody" },
    ]);
  });
});

describe("room summary contracts", () => {
  it("decodes members and provider identity", () => {
    const summary = decodeRoomSummary({
      id: "room-1",
      projectId: "p",
      title: "Sprint",
      status: "active",
      turnsUsed: 1,
      maxTurns: 40,
      updatedAt: "2026-12-13T00:00:00.000Z",
      members: [
        {
          id: "m1",
          threadId: "t1",
          name: "Developer",
          handle: "dev",
          accentColor: "sage",
          providerInstanceId: "codex",
          status: "active",
        },
      ],
    });
    expect(summary.members[0]?.providerInstanceId).toBe("codex");
    expect(summary.updatedAt).toBe("2026-12-13T00:00:00.000Z");
  });

  it("offers six accents and falls back to stone", () => {
    expect(ROOM_ACCENT_COLORS).toEqual(["stone", "rose", "mist", "sage", "amber", "aqua"]);
    expect(roomAccentHex("sage")).not.toBe(roomAccentHex("stone"));
    expect(roomAccentHex("nope")).toBe(roomAccentHex("stone"));
  });
});

describe("room routing budgets", () => {
  it("routes mentioned active members at the next depth", () => {
    expect(routing({ mentionedIds: ["dev", "test"], depth: 2 })).toEqual({
      ok: true,
      targets: ["dev", "test"],
      nextDepth: 3,
    });
  });

  it("rejects an agent fan-out beyond the target limit", () => {
    expect(
      routing({
        mentionedIds: ["dev", "test", "design", "muted"],
        activeMemberIds: ["dev", "test", "design", "muted"],
      }),
    ).toMatchObject({ ok: false });
  });

  it("does not route when paused, exhausted, or beyond depth", () => {
    expect(routing({ status: "paused" })).toMatchObject({ ok: false });
    expect(routing({ turnsUsed: 41 })).toMatchObject({ ok: true });
    expect(routing({ turnsUsed: 5, maxTurns: 5 })).toMatchObject({ ok: false });
    expect(routing({ depth: ROOM_DEFAULT_MAX_DEPTH + 1 })).toMatchObject({ ok: false });
  });

  it("uses human unmentioned policy without letting agents broadcast", () => {
    expect(
      routing({
        sender: "human",
        unmentionedPolicy: "last_speaker",
        lastSpeakerMemberId: "test",
      }),
    ).toMatchObject({ ok: true, targets: ["test"] });
    expect(routing({ sender: "human", mentionAll: true })).toMatchObject({
      ok: true,
      targets: ["dev", "test", "design"],
    });
    expect(routing({ sender: "member", mentionAll: true, unmentionedPolicy: "all" })).toMatchObject(
      { ok: true, targets: [] },
    );
  });
});

describe("room member thread ids", () => {
  it("recognizes only locally created room member threads", () => {
    const memberThreadId = roomMemberThreadId(RoomId.make("room:abc"), 2);
    expect(memberThreadId).toBe("thread:room:abc:member:2");
    expect(isRoomMemberThreadId(memberThreadId)).toBe(true);
    expect(isRoomMemberThreadId("thread:room:abc")).toBe(false);
    expect(isRoomMemberThreadId("thread:abc")).toBe(false);
  });
});
