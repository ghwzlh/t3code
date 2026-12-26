import type { RoomFrame, RoomId } from "@t3tools/contracts/rooms";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as PubSub from "effect/PubSub";
import type { RoomService } from "./RoomService.ts";
export const subscribeRoom =
  (changes: PubSub.PubSub<RoomId>, get: RoomService["Service"]["get"]) => (roomId: RoomId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changes);
        const initial = yield* get(roomId);
        const updates = Stream.fromSubscription(subscription).pipe(
          Stream.filter((id) => id === roomId),
          Stream.mapEffect(() => get(roomId)),
          Stream.mapAccum(
            () => initial,
            (previous, current): readonly [typeof initial, ReadonlyArray<RoomFrame>] => {
              const {
                memory,
                objective,
                members,
                messages,
                runs,
                receipts,
                scheduled = [],
                activities = [],
                ...metadata
              } = current;
              const oldActivities = new Map(previous.activities?.map((item) => [item.id, item]));
              const changed = activities.filter((item) => {
                const old = oldActivities.get(item.id);
                oldActivities.delete(item.id);
                return (
                  old?.text !== item.text ||
                  old.status !== item.status ||
                  old.itemType !== item.itemType ||
                  old.commandDescription !== item.commandDescription ||
                  JSON.stringify(old.changedFiles) !== JSON.stringify(item.changedFiles)
                );
              });
              const membersChanged =
                members.length !== previous.members.length ||
                members.some((member, index) => {
                  const old = previous.members[index];
                  return (
                    old?.id !== member.id ||
                    old.status !== member.status ||
                    old.generation !== member.generation ||
                    old.unreadFrom !== member.unreadFrom ||
                    old.lastSpokeAt !== member.lastSpokeAt
                  );
                });
              const scheduledChanged =
                scheduled.length !== (previous.scheduled?.length ?? 0) ||
                scheduled.some(
                  (item, index) =>
                    item.id !== previous.scheduled?.[index]?.id ||
                    item.failed !== previous.scheduled?.[index]?.failed,
                );
              const oldMessages = new Map(
                previous.messages.map((message) => [message.id, message]),
              );
              const changedMessages = messages.filter(
                (message) =>
                  message.sequence >= previous.nextSequence ||
                  (oldMessages.has(message.id) &&
                    (oldMessages.get(message.id)?.text !== message.text ||
                      oldMessages.get(message.id)?.finalAnswer !== message.finalAnswer)),
              );
              const previousRuns = new Map(previous.runs?.map((run) => [run.id, run]));
              const changedRuns = runs?.filter(
                (run) => JSON.stringify(run) !== JSON.stringify(previousRuns.get(run.id)),
              );
              const removedRunIds = previous.runs
                ?.filter(
                  (run) =>
                    !runs?.some((currentRun) => currentRun.id === run.id) &&
                    (run.status === "pending" ||
                      run.status === "uncertain" ||
                      run.status === "accepted" ||
                      run.status === "failed" ||
                      run.status === "interrupting"),
                )
                .map((run) => run.id);
              const runsChanged = !!changedRuns?.length || !!removedRunIds?.length;
              const receiptsChanged =
                JSON.stringify(receipts) !== JSON.stringify(previous.receipts);
              const memoryChanged = memory.version !== previous.memory.version;
              if (
                !changed.length &&
                !runsChanged &&
                !receiptsChanged &&
                !changedMessages.length &&
                current.coordinatorId === previous.coordinatorId &&
                JSON.stringify(current.tasks) === JSON.stringify(previous.tasks) &&
                !oldActivities.size &&
                !scheduledChanged &&
                !memoryChanged &&
                !membersChanged &&
                previous.objective === objective &&
                previous.updatedAt === current.updatedAt &&
                previous.nextSequence === current.nextSequence &&
                previous.status === current.status &&
                previous.turnsUsed === current.turnsUsed &&
                previous.storageWarning === current.storageWarning &&
                previous.hasWork === current.hasWork &&
                previous.epoch === current.epoch &&
                previous.title === current.title &&
                previous.pauseReason === current.pauseReason &&
                previous.maxTurns === current.maxTurns &&
                previous.maxDepth === current.maxDepth &&
                previous.defaultMemberId === current.defaultMemberId &&
                previous.unmentionedPolicy === current.unmentionedPolicy
              )
                return [previous, []];
              if ((messages[0]?.sequence ?? current.nextSequence) > previous.nextSequence)
                return [current, [{ snapshot: current }]];
              return [
                current,
                [
                  {
                    delta: {
                      ...metadata,
                      ...(scheduledChanged ? { scheduled } : {}),
                      ...(changed.length ? { activities: changed } : {}),
                      ...(oldActivities.size
                        ? { removedActivityIds: [...oldActivities.keys()] }
                        : {}),
                      ...(memoryChanged ? { memory } : {}),
                      ...(membersChanged ? { members } : {}),
                      ...(previous.objective === objective ? {} : { objective }),
                      ...(runsChanged ? { runs: changedRuns, removedRunIds } : {}),
                      ...(receiptsChanged ? { receipts } : {}),
                      messages: changedMessages,
                    },
                  },
                ],
              ];
            },
          ),
        );
        return Stream.concat(Stream.succeed<RoomFrame>({ snapshot: initial }), updates);
      }),
    );
