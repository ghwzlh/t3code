import { describe, expect, it } from "@effect/vitest";

import {
  BotId,
  botChatThreadId,
  botHomeThreadId,
  isBotThreadId,
  isBotRoomOverlap,
} from "./bots.ts";
import { isRoomMemberThreadId, roomMemberThreadId, RoomId } from "./rooms.ts";

describe("bot thread identities", () => {
  it("mints bot threads distinct from room member threads", () => {
    const botId = BotId.make("bot:1234");
    const home = botHomeThreadId(botId);
    const chat = botChatThreadId(botId, "look-around-1");
    expect(home).toBe("thread:bot:1234:home");
    expect(chat).toBe("thread:bot:1234:chat:look-around-1");
    expect(isBotThreadId(home)).toBe(true);
    expect(isBotThreadId(chat)).toBe(true);
    expect(isRoomMemberThreadId(home)).toBe(false);
    expect(isRoomMemberThreadId(chat)).toBe(false);

    const roomThread = roomMemberThreadId(RoomId.make("room:abc"), 0);
    expect(isRoomMemberThreadId(roomThread)).toBe(true);
    expect(isBotThreadId(roomThread)).toBe(false);
    expect(isBotThreadId("thread:ordinary")).toBe(false);
    expect(isBotThreadId("thread:bot:1234:other")).toBe(false);
    expect(isBotRoomOverlap({ threadId: home, roomMemberThreadIds: new Set() })).toBe(false);
  });
});
