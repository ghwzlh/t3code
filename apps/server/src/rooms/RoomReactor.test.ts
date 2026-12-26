import { assert, it } from "@effect/vitest";
import { EventId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

import * as RoomReactor from "./RoomReactor.ts";

const terminalEvent = (): OrchestrationV2DomainEvent => {
  const now = DateTime.nowUnsafe();
  return {
    id: EventId.make("event:room-terminal"),
    type: "run.updated",
    threadId: ThreadId.make("thread-member"),
    occurredAt: now,
    payload: {
      id: RunId.make("run-member"),
      threadId: ThreadId.make("thread-member"),
      ordinal: 1,
      providerInstanceId: "codex",
      modelSelection: { instanceId: "codex", model: "gpt-5.4" },
      providerThreadId: null,
      userMessageId: "message-room-wake",
      rootNodeId: null,
      activeAttemptId: null,
      status: "completed",
      requestedAt: now,
      startedAt: now,
      completedAt: now,
      checkpointId: null,
      contextHandoffId: null,
    },
  } as unknown as OrchestrationV2DomainEvent;
};

it.effect("publishes a terminal room run through the room service", () =>
  Effect.gen(function* () {
    const seen = Ref.makeUnsafe<ReadonlyArray<unknown>>([]);
    yield* RoomReactor.handleTerminal(
      {
        pendingForThread: () => Effect.undefined,
        runTerminal: (input) => Ref.update(seen, (all) => [...all, input]),
        drain: () => Effect.die("No pending room to drain"),
      },
      terminalEvent(),
    );
    assert.deepEqual(yield* Ref.get(seen), [
      {
        threadId: "thread-member",
        runId: "run-member",
        userMessageId: "message-room-wake",
        status: "completed",
      },
    ]);
  }),
);
