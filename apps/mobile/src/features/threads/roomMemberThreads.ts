import { isBotThreadId } from "@t3tools/contracts/bots";
import { roomThreadKey } from "@t3tools/client-runtime/state/room-visuals";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

/** Hides member transcripts and bot threads from a chat list, except the one the user has open. */
export function filterRoomMemberThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  memberThreadKeys: ReadonlySet<string>,
  openThreadKey: string | null,
): ReadonlyArray<EnvironmentThreadShell> {
  return threads.filter((thread) => {
    const key = roomThreadKey(thread.environmentId, thread.id);
    if (key === openThreadKey) return true;
    if (isBotThreadId(thread.id)) return false;
    return !memberThreadKeys.has(key);
  });
}
