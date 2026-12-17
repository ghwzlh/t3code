export function filterRoomMemberThreads<T>(
  threads: ReadonlyArray<T>,
  memberKeys: ReadonlySet<string>,
  keepKey: string | null,
  keyOf: (thread: T) => string,
): ReadonlyArray<T> {
  return threads.filter((thread) => {
    const key = keyOf(thread);
    return key === keepKey || !memberKeys.has(key);
  });
}
