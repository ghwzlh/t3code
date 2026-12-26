import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { assert, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { RoomError, RoomRoleId, type RoomRoleSaveInput } from "@t3tools/contracts/rooms";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import AvatarMigration from "../persistence/Migrations/189_RoomRoleAvatar.ts";
import RoomsMigration from "../persistence/Migrations/187_Rooms.ts";
import * as RoomRoles from "./RoomRoles.ts";

const input = (overrides: Partial<RoomRoleSaveInput> = {}): RoomRoleSaveInput => ({
  name: "Developer",
  handle: "dev",
  description: "Builds the change",
  instructions: "Implement and hand off to @test.",
  accentColor: "sage",
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  ...overrides,
});

const withRoles = <A, E>(
  use: Effect.Effect<A, E, RoomRoles.RoomRoleStore | import("effect/sql/SqlClient").SqlClient>,
) => {
  const database = NodeSqliteClient.layer({ filename: ":memory:" });
  return use.pipe(
    Effect.provide(
      RoomRoles.layer.pipe(
        Layer.provideMerge(Layer.effectDiscard(Effect.andThen(RoomsMigration, AvatarMigration))),
        Layer.provideMerge(database),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
    Effect.scoped,
  );
};

it.effect("saves, edits, lists, and removes a role", () =>
  withRoles(
    Effect.gen(function* () {
      const roles = yield* RoomRoles.RoomRoleStore;
      const saved = yield* roles.save(input({ avatar: 0 }));
      assert.equal(saved.id, "dev");
      assert.deepEqual(yield* roles.list(), [saved]);

      assert.equal((yield* Effect.flip(roles.save(input()))).code, "conflict");
      const edited = yield* roles.save(
        input({ roleId: saved.id, name: "Builder", instructions: "Build it." }),
      );
      assert.equal(edited.name, "Builder");
      assert.equal(edited.avatar, 0);
      assert.equal((yield* roles.snapshot(RoomRoleId.make("dev")))?.instructions, "Build it.");

      yield* roles.remove(RoomRoleId.make("dev"));
      assert.deepEqual(yield* roles.list(), []);
    }),
  ),
);

it.effect("reports a conflicting handle and a missing snapshot", () =>
  withRoles(
    Effect.gen(function* () {
      const roles = yield* RoomRoles.RoomRoleStore;
      yield* roles.save(input());
      const conflict = yield* Effect.flip(
        roles.save(input({ roleId: RoomRoleId.make("other"), name: "Other" })),
      );
      assert.instanceOf(conflict, RoomError);
      assert.equal(conflict.code, "conflict");
      assert.isNull(yield* roles.snapshot(RoomRoleId.make("missing")));
    }),
  ),
);
