import { MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import { RoomId, type RoomError } from "@t3tools/contracts/rooms";
import {
  OrchestratorMcpThreadWaitResult,
  OrchestratorMcpThreadReadResult,
} from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Duration from "effect/Duration";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import type * as SqlClient from "effect/sql/SqlClient";
import type { KeyedLock } from "@t3tools/shared/KeyedLock";
import type { PeerMcpClient } from "../peer/PeerMcpClient.ts";
import type { RoomService } from "./RoomService.ts";
import type { RoomGateway } from "./RoomGateway.ts";
import type { DeliveryRow } from "./roomRows.ts";
import { isRoomTerminal, readRemoteReply } from "./roomDelivery.ts";
import {
  ExchangeOutput,
  type RemoteTurn,
  type RoomOperation,
  type RoomReply,
} from "./roomExchange.ts";
export const makeRoomRecovery = Effect.fnUntraced(function* ({
  sql,
  requirePeers,
  serviceScope,
  roomLocks,
  changes,
  now,
  get,
  gateway,
  recordActivity,
  confirmStops,
  runTerminal,
  handleRemoteOperation,
}: {
  sql: SqlClient.SqlClient;
  requirePeers: Effect.Effect<PeerMcpClient["Service"], RoomError>;
  serviceScope: Scope.Scope;
  roomLocks: KeyedLock<RoomId>;
  changes: PubSub.PubSub<RoomId>;
  now: () => string;
  get: RoomService["Service"]["get"];
  gateway: RoomGateway["Service"];
  recordActivity: RoomService["Service"]["recordActivity"];
  confirmStops: (id: RoomId) => Effect.Effect<void, RoomError>;
  runTerminal: RoomService["Service"]["runTerminal"];
  handleRemoteOperation: (
    turn: RemoteTurn,
    op: RoomOperation,
  ) => Effect.Effect<RoomReply, RoomError>;
}) {
  const activeRemoteWatches = yield* Ref.make<ReadonlySet<string>>(new Set());
  const recordWatchFailure = Effect.fn("RoomService.recordWatchFailure")(function* (
    input: RemoteTurn,
    message: string,
  ) {
    const fallback = yield* sql`UPDATE room_deliveries SET attempts=attempts+1,outcome='completed'
      WHERE delivery_id=${input.deliveryId} AND outcome='finishing' AND attempts>=4 RETURNING delivery_id`.pipe(
      Effect.orDie,
    );
    if (fallback.length) {
      yield* PubSub.publish(changes, input.roomId);
      return true;
    }
    yield* sql`
      UPDATE room_deliveries SET error = ${message}, attempts = attempts + 1, updated_at = ${now()}
      WHERE delivery_id = ${input.deliveryId} AND (state = 'accepted' OR outcome='finishing')
    `.pipe(Effect.orDie);
    const [row] = yield* sql<{ readonly attempts: number }>`
      SELECT attempts FROM room_deliveries WHERE delivery_id = ${input.deliveryId} AND state = 'accepted'
    `.pipe(Effect.orElseSucceed(() => []));
    if (row === undefined || row.attempts < 5) return false;
    const failed = yield* sql`
      UPDATE room_deliveries SET state = 'failed', updated_at = ${now()}
      WHERE delivery_id = ${input.deliveryId} AND state = 'accepted' RETURNING delivery_id
    `.pipe(Effect.orDie);
    if (!failed.length) return true;
    yield* sql`
      UPDATE rooms SET status = 'paused',
        pause_reason = ${`A remote member stopped answering after 5 attempts: ${message}`},
        updated_at = ${now()}
      WHERE room_id = ${input.roomId} AND status = 'active'
    `.pipe(Effect.orDie);
    yield* PubSub.publish(changes, input.roomId);
    return true;
  });
  const watchRemoteDeliveryImpl = Effect.fn("RoomService.watchRemoteDelivery")(function* (
    input: RemoteTurn,
  ) {
    const client = yield* requirePeers;
    const environmentId = input.member.environmentId;
    if (environmentId === undefined) return;
    const limits = {
      runtimeMode: input.member.role.runtimeMode,
      interactionMode: input.member.role.interactionMode,
    };
    let failures = 0;
    const replies = new Map<string, RoomReply>();
    const retryDelay = () => Duration.seconds(Math.min(30, 2 ** Math.min(failures, 5)));
    while (true) {
      const [active] = yield* sql<
        Pick<DeliveryRow, "target_message_id">
      >`SELECT target_message_id FROM room_deliveries WHERE delivery_id=${input.deliveryId} AND (state='accepted' OR outcome='finishing')`.pipe(
        Effect.orDie,
      );
      if (!active) return;
      const prefix = `${input.deliveryId}:`;
      const messageId = active.target_message_id.startsWith(prefix)
        ? active.target_message_id.slice(prefix.length)
        : undefined;
      const exchange = (response?: { id: string; reply: RoomReply }) =>
        client.call({
          environmentId,
          tool: "t3_room_exchange",
          arguments: {
            threadId: input.member.threadId,
            runId: input.runId,
            ...(response ? { response } : {}),
          },
          limits,
          success: ExchangeOutput,
        });
      const request = yield* exchange().pipe(
        Effect.map((value) => value.request),
        Effect.orElseSucceed(() => undefined),
      );
      if (request) {
        let reply = replies.get(request.id);
        if (reply === undefined) {
          reply = yield* handleRemoteOperation(input, request.operation).pipe(
            Effect.catch((error) => Effect.succeed({ error: error.message })),
          );
          replies.set(request.id, reply);
        }
        // Retry only the response. The host may already have committed a memory update or finish.
        const delivered = yield* exchange({ id: request.id, reply }).pipe(
          Effect.retry({ times: 3, schedule: Schedule.spaced("500 millis") }),
          Effect.as(true),
          Effect.catch((cause) =>
            Effect.logWarning("Room response unconfirmed", { cause }).pipe(Effect.as(false)),
          ),
        );
        if (delivered) replies.delete(request.id);
        continue;
      }
      const waited = yield* client
        .call({
          environmentId,
          tool: "t3_thread_wait",
          arguments: {
            environmentId,
            threadId: input.member.threadId,
            runId: input.runId,
            timeoutMs: 3_000,
          },
          limits,
          success: OrchestratorMcpThreadWaitResult,
        })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Waiting for a remote room member failed", {
              roomId: input.roomId,
              threadId: input.member.threadId,
              cause,
            }).pipe(Effect.as(null)),
          ),
        );
      if (waited === null) {
        failures += 1;
        if (
          yield* recordWatchFailure(input, `Remote member unreachable; retrying (${failures}).`)
        ) {
          return;
        }
        yield* Effect.sleep(retryDelay());
        continue;
      }
      const readActivity = (beforePosition?: number) =>
        client
          .call({
            environmentId,
            tool: "t3_thread_read",
            limits,
            arguments: {
              threadId: input.member.threadId,
              view: "activity",
              limit: 32,
              maxCharsPerItem: 12000,
              ...(beforePosition === undefined ? {} : { beforePosition }),
            },
            success: OrchestratorMcpThreadReadResult,
          })
          .pipe(Effect.orElseSucceed(() => undefined));
      const page =
        waited.timedOut || waited.runId === input.runId ? yield* readActivity() : undefined;
      const status = waited.status;
      const completed = !waited.timedOut && waited.runId === input.runId && status === "completed";
      // A steer can predate the activity window. Verify the wake in message history before publishing.
      const result =
        completed || page?.items.length
          ? yield* readRemoteReply(
              client,
              environmentId,
              input.member,
              input.runId,
              messageId,
              completed ? "reply" : "ownership",
            ).pipe(Effect.orElseSucceed(() => undefined))
          : undefined;
      if (page && result) {
        // Reconcile the complete terminal run, even when it emitted more than one page between polls.
        const pages = [page];
        if (!waited.timedOut) {
          let cursor = page.earlierPosition;
          while (
            cursor != null &&
            !pages
              .at(-1)!
              .items.some((item) => item.type === "user_message" && item.runId === input.runId)
          ) {
            const older = yield* readActivity(cursor);
            if (
              !older ||
              !older.items.length ||
              (older.earlierPosition != null && older.earlierPosition >= cursor)
            )
              break;
            pages.push(older);
            cursor = older.earlierPosition;
          }
        }
        for (const part of pages.reverse())
          yield* recordActivity({
            threadId: input.member.threadId,
            deliveryId: input.deliveryId,
            runId: input.runId,
            items: part.items,
          });
      }
      if (waited.timedOut) {
        failures = 0;
        yield* sql`UPDATE room_deliveries SET attempts = 0, error = NULL, updated_at = ${now()}
          WHERE delivery_id = ${input.deliveryId} AND attempts > 0 AND (state = 'accepted' OR outcome = 'finishing')`.pipe(
          Effect.orDie,
        );
        continue;
      }
      if (waited.runId !== input.runId || !isRoomTerminal(status)) {
        failures += 1;
        if (
          yield* recordWatchFailure(
            input,
            `Remote member returned a mismatched run; retrying (${failures}).`,
          )
        ) {
          return;
        }
        yield* Effect.sleep(retryDelay());
        continue;
      }
      if (completed && result === undefined) {
        failures++;
        if (
          yield* recordWatchFailure(input, `Remote response unreadable; retrying (${failures}).`)
        ) {
          return;
        }
        yield* Effect.sleep(retryDelay());
        continue;
      }
      yield* runTerminal({
        threadId: input.member.threadId,
        runId: input.runId,
        deliveryId: input.deliveryId,
        userMessageId: MessageId.make(messageId ?? active.target_message_id),
        status,
        finalText: result === null ? null : (result?.text ?? ""),
        ...(result?.itemId === undefined ? {} : { finalItemId: result.itemId }),
      });
      return;
    }
  });

  const watchRemoteDelivery = Effect.fn("RoomService.ensureRemoteWatch")(function* (
    input: RemoteTurn,
  ) {
    const acquired = yield* Ref.modify(activeRemoteWatches, (active) =>
      active.has(input.deliveryId)
        ? [false, active]
        : [true, new Set([...active, input.deliveryId])],
    );
    if (!acquired) return;
    yield* watchRemoteDeliveryImpl(input).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Remote room delivery watch failed", {
          roomId: input.roomId,
          threadId: input.member.threadId,
          cause,
        }),
      ),
      Effect.ensuring(
        Ref.update(activeRemoteWatches, (active) => {
          const next = new Set(active);
          next.delete(input.deliveryId);
          return next;
        }),
      ),
    );
  });

  const recoverDeliveries: Effect.Effect<void, never> = Effect.gen(function* () {
    const interrupted = yield* sql<{
      room_id: string;
    }>`SELECT room_id FROM rooms WHERE status IN ('stopping','archiving') UNION SELECT room_id FROM room_deliveries WHERE state IN ('stopping','interrupting')`.pipe(
      Effect.orElseSucceed(() => []),
    );
    for (const row of interrupted) {
      const id = RoomId.make(row.room_id);
      yield* roomLocks
        .withLock(id, confirmStops(id))
        .pipe(
          Effect.catchCause((cause) => Effect.logWarning("Retrying a room stop failed", { cause })),
        );
    }
    const rows = yield* sql<DeliveryRow>`
      SELECT delivery.* FROM room_deliveries AS delivery
      JOIN room_members AS member ON member.member_id = delivery.member_id
      WHERE (delivery.state = 'accepted' OR delivery.outcome='finishing')
        AND delivery.target_run_id IS NOT NULL
        AND member.generation = delivery.generation
    `.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<DeliveryRow>));
    yield* Effect.forEach(
      rows,
      (delivery) =>
        Effect.gen(function* () {
          const room = yield* get(RoomId.make(delivery.room_id)).pipe(
            Effect.orElseSucceed(() => null),
          );
          if (
            room === null ||
            room.status === "stopping" ||
            room.status === "stopped" ||
            room.status === "archived"
          )
            return;
          const member = room.members.find((candidate) => candidate.id === delivery.member_id);
          if (
            member === undefined ||
            room.epoch !== delivery.epoch ||
            member.status !== "active" ||
            member.generation !== delivery.generation ||
            delivery.target_run_id === null
          ) {
            return;
          }
          if (member.environmentId === undefined) {
            const run = yield* gateway
              .readRun(member.threadId, RunId.make(delivery.target_run_id))
              .pipe(Effect.orElseSucceed(() => undefined));
            if (run && isRoomTerminal(run.status))
              yield* runTerminal({
                threadId: member.threadId,
                runId: run.id,
                userMessageId: run.userMessageId,
                status: run.status,
              });
            return;
          }
          yield* watchRemoteDelivery({
            roomId: room.id,
            member,
            deliveryId: delivery.delivery_id,
            runId: RunId.make(delivery.target_run_id),
          }).pipe(Effect.forkIn(serviceScope));
        }),
      { discard: true },
    );
  });

  return { watchRemoteDelivery, recoverDeliveries };
});
