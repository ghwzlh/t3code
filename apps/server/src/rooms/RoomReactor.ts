import { isRoomMemberThreadId } from "@t3tools/contracts/rooms";
import {
  type OrchestrationV2DomainEvent,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as RoomService from "./RoomService.ts";

import { isRoomTerminal } from "./roomDelivery.ts";
export class RoomReactor extends Context.Service<
  RoomReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  }
>()("t3/rooms/RoomReactor") {}

export const handleTerminal = Effect.fnUntraced(function* (
  rooms: Pick<RoomService.RoomService["Service"], "runTerminal" | "pendingForThread" | "drain">,
  event: OrchestrationV2DomainEvent,
) {
  if (event.type !== "run.updated" || !isRoomTerminal(event.payload.status)) return;
  yield* rooms.runTerminal({
    threadId: event.threadId,
    runId: event.payload.id,
    userMessageId: event.payload.userMessageId,
    status: event.payload.status,
  });
  // A member may have finished private work that held a pending room delivery.
  const pending = yield* rooms
    .pendingForThread(event.threadId)
    .pipe(Effect.orElseSucceed(() => undefined));
  if (pending) yield* rooms.drain(pending);
});

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const rooms = yield* RoomService.RoomService;

  const handle: RoomReactor["Service"]["handle"] = Effect.fnUntraced(function* (event) {
    if (
      event.type === "message.updated" &&
      event.payload.role === "user" &&
      event.payload.createdBy === "user"
    ) {
      const membership = yield* rooms
        .forThread(event.threadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (membership)
        yield* rooms
          .memberAction({
            roomId: membership.room.id,
            memberId: membership.member.id,
            action: "takeover",
          })
          .pipe(
            Effect.catch((cause) => Effect.logWarning("Room member takeover failed", { cause })),
          );
      return;
    }
    yield* handleTerminal(rooms, event);
  });

  // Flush streaming updates before the terminal event closes their delivery.
  const handleBatch = Effect.fnUntraced(function* (events: readonly OrchestrationV2DomainEvent[]) {
    const pending = new Map<string, OrchestrationV2TurnItem[]>();
    const flush = Effect.fnUntraced(function* () {
      for (const items of pending.values()) {
        const first = items[0];
        if (first?.runId)
          yield* rooms.recordActivity({ threadId: first.threadId, runId: first.runId, items });
      }
      pending.clear();
    });
    for (const event of events) {
      if (event.type === "turn-item.updated") {
        const item = event.payload;
        if (!item.runId) continue;
        const entries = pending.get(item.runId);
        if (entries) entries.push(item);
        else pending.set(item.runId, [item]);
      } else {
        yield* flush();
        yield* handle(event);
      }
    }
    yield* flush();
  });

  const start: RoomReactor["Service"]["start"] = Effect.fn("RoomReactor.start")(function* () {
    yield* forkParked(
      rooms.storage.sweep().pipe(
        Effect.catchCause((cause) => Effect.logWarning("Room storage sweep failed", { cause })),
        Effect.repeat(Schedule.spaced("6 hours")),
        Effect.asVoid,
      ),
    );
    const pending = yield* rooms.pendingRoomIds.pipe(Effect.orElseSucceed(() => []));
    yield* Effect.forEach(pending, rooms.drain, { concurrency: 4, discard: true });
    yield* rooms.recoverDeliveries;
    // Retries remote sends whose outcome was unknown and reattaches watchers after a transient
    // provider or peer failure. Watcher ids are deduplicated by RoomService.
    yield* forkParked(
      Effect.gen(function* () {
        const pending = yield* rooms.pendingRoomIds.pipe(Effect.orElseSucceed(() => []));
        yield* Effect.forEach(pending, rooms.drain, { concurrency: 4, discard: true });
        yield* rooms.recoverDeliveries;
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("room delivery recovery sweep failed", { cause }),
        ),
        Effect.repeat(Schedule.spaced("15 seconds")),
        Effect.asVoid,
      ),
    );
    yield* forkParked(
      orchestrator.streamDomainEvents.pipe(
        Stream.filter(
          (event) =>
            (event.type === "turn-item.updated" && isRoomMemberThreadId(event.threadId)) ||
            (event.type === "message.updated" &&
              isRoomMemberThreadId(event.threadId) &&
              event.payload.role === "user" &&
              event.payload.createdBy === "user") ||
            (event.type === "run.updated" &&
              isRoomMemberThreadId(event.threadId) &&
              isRoomTerminal(event.payload.status)),
        ),
        Stream.groupedWithin(128, "120 millis"),
        Stream.runForEach((events) =>
          handleBatch(events).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("publishing a room turn failed", { cause }),
            ),
          ),
        ),
        Effect.catchCause((cause) => Effect.logWarning("room event stream failed", { cause })),
      ),
    );
  });

  return { start, handle: (event) => handleBatch([event]) } satisfies RoomReactor["Service"];
});

export const layer = Layer.effect(RoomReactor, make);
