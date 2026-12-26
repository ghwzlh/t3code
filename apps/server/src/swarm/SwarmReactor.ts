import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { forkParked } from "../serverActivation.ts";
import * as SwarmService from "./SwarmService.ts";

export class SwarmReactor extends Context.Service<
  SwarmReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  }
>()("t3/swarm/SwarmReactor") {}

const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const swarms = yield* SwarmService.SwarmService;

  const handle: SwarmReactor["Service"]["handle"] = Effect.fn("SwarmReactor.handle")(
    function* (event) {
      if (event.type !== "run.updated") return;
      yield* swarms.onWorkerRunStatus(event.threadId, event.payload.status).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Swarm reactor run status sync failed", {
            threadId: event.threadId,
            cause,
          }),
        ),
      );
    },
  );

  const start: SwarmReactor["Service"]["start"] = Effect.fn("SwarmReactor.start")(function* () {
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        handle(event).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Swarm reactor event failed", {
              threadId: event.threadId,
              cause,
            }),
          ),
        ),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Swarm reactor event stream failed", { cause }),
        ),
      ),
    );
  });

  return SwarmReactor.of({ start, handle });
});

export const layer = Layer.effect(SwarmReactor, make);
