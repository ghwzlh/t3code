import * as Schema from "effect/Schema";

import { useLocalStorage } from "./useLocalStorage";

export function useRoomMemberThreadsVisible() {
  return useLocalStorage("t3.rooms.sidebar.memberThreadsVisible", false, Schema.Boolean);
}
