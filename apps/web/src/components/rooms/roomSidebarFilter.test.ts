import { describe, expect, it } from "vite-plus/test";

import { filterRoomMemberThreads } from "./roomSidebarFilter";

const threads = [
  { environmentId: "env-a", id: "t1" },
  { environmentId: "env-a", id: "t2" },
  { environmentId: "env-b", id: "t1" },
];
const keyOf = (thread: (typeof threads)[number]) => `${thread.environmentId}:${thread.id}`;

describe("filterRoomMemberThreads", () => {
  it("hides member threads by composite key", () => {
    expect(filterRoomMemberThreads(threads, new Set(["env-a:t1"]), null, keyOf).map(keyOf)).toEqual(
      ["env-a:t2", "env-b:t1"],
    );
  });

  it("keeps the currently routed member thread", () => {
    expect(
      filterRoomMemberThreads(threads, new Set(["env-a:t1"]), "env-a:t1", keyOf).map(keyOf),
    ).toEqual(["env-a:t1", "env-a:t2", "env-b:t1"]);
  });
});
