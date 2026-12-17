import type { RoomFrame, RoomId } from "@t3tools/contracts";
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
                scheduled = [],
                activities = [],
                ...metadata
              } = current;
              const oldActivities = new Map(previous.activities?.map((item) => [item.id, item]));
              const changed = activities.filter((item) => {
                const old = oldActivities.get(item.id);
                oldActivities.delete(item.id);
                return old?.text !== item.text || old.status !== item.status;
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
              const memoryChanged = memory.version !== previous.memory.version;
              if (
                !changed.length &&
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
                      messages: messages.filter(
                        (message) => message.sequence >= previous.nextSequence,
                      ),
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
