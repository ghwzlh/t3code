import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { roomThreadKey } from "@t3tools/client-runtime/state/room-visuals";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { describe, expect, it } from "vite-plus/test";

import { filterRoomMemberThreads } from "./roomMemberThreads";

function thread(environmentId: string, id: string): EnvironmentThreadShell {
  return {
    environmentId: EnvironmentId.make(environmentId),
    id: ThreadId.make(id),
  } as EnvironmentThreadShell;
}

describe("filterRoomMemberThreads", () => {
  it("hides member transcripts but keeps the open one", () => {
    const member = thread("local", "member-thread");
    const open = thread("local", "open-thread");
    const chat = thread("local", "chat");
    const keys = new Set([roomThreadKey(member.environmentId, member.id)]);

    expect(
      filterRoomMemberThreads([member, open, chat], keys, null).map((entry) => entry.id),
    ).toEqual(["open-thread", "chat"]);
    expect(
      filterRoomMemberThreads(
        [member, open, chat],
        keys,
        roomThreadKey(member.environmentId, member.id),
      ).map((entry) => entry.id),
    ).toEqual(["member-thread", "open-thread", "chat"]);
  });

  it("does nothing without member threads", () => {
    const chat = thread("local", "chat");
    expect(filterRoomMemberThreads([chat], new Set(), null)).toEqual([chat]);
  });
});
