import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import type * as Scope from "effect/Scope";

import { forkParked } from "../serverActivation.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { isRoomTerminal } from "../rooms/roomDelivery.ts";
import * as BotService from "./BotService.ts";
import * as BotConnectorService from "./BotConnectorService.ts";

/**
 * Observes terminal runs on bot threads and applies the turn-end memory rules:
 * additions are accepted, accidental deletions are restored, tidy runs replace the baseline.
 */
export class BotReactor extends Context.Service<
  BotReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  }
>()("t3/bots/BotReactor") {}

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const bots = yield* BotService.BotService;
  const connectors = yield* Effect.serviceOption(BotConnectorService.BotConnectorService);

  const handle: BotReactor["Service"]["handle"] = Effect.fn("BotReactor.handle")(function* (event) {
    if (event.type !== "run.updated") return;
    if (!isRoomTerminal(event.payload.status)) return;
    const membership = yield* bots.forThread(event.threadId).pipe(Effect.orElseSucceed(() => null));
    if (membership !== null) {
      yield* bots.onRunTerminal(membership.bot.id, membership.role).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Bot turn-end memory sync failed", {
            botId: membership.bot.id,
            cause,
          }),
        ),
      );
    }
    if (Option.isSome(connectors)) {
      yield* connectors.value
        .deliverLarkRunReply({ threadId: event.threadId, runId: event.payload.id })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Bot connector reply delivery failed", {
              runId: event.payload.id,
              cause,
            }),
          ),
        );
    }
  });

  const start: BotReactor["Service"]["start"] = Effect.fn("BotReactor.start")(function* () {
    yield* forkParked(
      bots.itemsCheckBack().pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Bot waiting-item check-back failed", { cause }),
        ),
        Effect.repeat(Schedule.spaced("15 minutes")),
        Effect.asVoid,
      ),
    );
    if (Option.isSome(connectors)) {
      yield* forkParked(
        connectors.value.pollGoogle().pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Bot Google connector poll failed", { cause }),
          ),
          Effect.repeat(Schedule.spaced("2 minutes")),
          Effect.asVoid,
        ),
      );
    }
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        handle(event).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Bot reactor event failed", { threadId: event.threadId, cause }),
          ),
        ),
      ).pipe(Effect.catchCause((cause) => Effect.logWarning("Bot event stream failed", { cause }))),
    );
  });

  return { start, handle };
});

export const layer = Layer.effect(BotReactor, make);
