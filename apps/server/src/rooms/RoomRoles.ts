import { RoomError, RoomRole, RoomRoleId, type RoomRoleSaveInput } from "@t3tools/contracts/rooms";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const encodeJson = Schema.encodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

interface RoleRow {
  readonly role_id: string;
  readonly name: string;
  readonly handle: string;
  readonly description: string;
  readonly instructions: string;
  readonly avatar: number | bigint | null;
  readonly accent_color: string;
  readonly provider_instance_id: string;
  readonly model_selection_json: string;
  readonly runtime_mode: string;
  readonly interaction_mode: string;
  readonly built_in: number | bigint;
  readonly created_at: string;
  readonly updated_at: string;
}

const decodeRole = Schema.decodeUnknownSync(RoomRole);

const asRoomError =
  (operation: string) =>
  (cause: unknown): RoomError =>
    new RoomError({ code: "unavailable", message: `Could not ${operation} room roles.`, cause });

function decode(row: RoleRow): RoomRole {
  return decodeRole({
    id: row.role_id,
    name: row.name,
    handle: row.handle,
    description: row.description,
    instructions: row.instructions,
    ...(row.avatar === null ? {} : { avatar: Number(row.avatar) }),
    accentColor: row.accent_color,
    providerInstanceId: row.provider_instance_id,
    modelSelection: JSON.parse(row.model_selection_json) as unknown,
    runtimeMode: row.runtime_mode,
    interactionMode: row.interaction_mode,
    builtIn: Number(row.built_in) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

export class RoomRoleStore extends Context.Service<
  RoomRoleStore,
  {
    readonly list: () => Effect.Effect<ReadonlyArray<RoomRole>, RoomError>;
    readonly save: (input: RoomRoleSaveInput) => Effect.Effect<RoomRole, RoomError>;
    readonly remove: (roleId: RoomRoleId) => Effect.Effect<void, RoomError>;
    readonly snapshot: (roleId: RoomRoleId) => Effect.Effect<RoomRole | null, RoomError>;
  }
>()("t3/rooms/RoomRoles/RoomRoleStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const list = Effect.fn("RoomRoles.list")(function* () {
    const rows = yield* sql<RoleRow>`
      SELECT * FROM room_roles ORDER BY built_in DESC, name COLLATE NOCASE, role_id
    `.pipe(Effect.mapError(asRoomError("read")));
    return rows.map(decode);
  });

  const save = Effect.fn("RoomRoles.save")(function* (input: RoomRoleSaveInput) {
    const roleId = input.roleId ?? RoomRoleId.make(input.handle);
    const now = DateTime.formatIso(yield* DateTime.now);
    const saved = yield* sql`
      INSERT INTO room_roles (
        role_id,
        name,
        handle,
        description,
        instructions,
        avatar,
        accent_color,
        provider_instance_id,
        model_selection_json,
        runtime_mode,
        interaction_mode,
        built_in,
        created_at,
        updated_at
      )
      VALUES (
        ${roleId},
        ${input.name},
        ${input.handle},
        ${input.description},
        ${input.instructions},
        ${input.avatar ?? null},
        ${input.accentColor},
        ${input.providerInstanceId},
        ${encodeJson(input.modelSelection)},
        ${input.runtimeMode},
        ${input.interactionMode},
        0,
        ${now},
        ${now}
      )
      ON CONFLICT(role_id) DO UPDATE SET
        name = excluded.name,
        handle = excluded.handle,
        description = excluded.description,
        instructions = excluded.instructions,
        avatar = COALESCE(excluded.avatar, room_roles.avatar),
        accent_color = excluded.accent_color,
        provider_instance_id = excluded.provider_instance_id,
        model_selection_json = excluded.model_selection_json,
        runtime_mode = excluded.runtime_mode,
        interaction_mode = excluded.interaction_mode,
        updated_at = excluded.updated_at
      WHERE ${input.roleId ?? null} IS NOT NULL
      RETURNING role_id
    `.pipe(
      Effect.mapError(
        (cause) =>
          new RoomError({
            code: "conflict",
            message: `Could not save role "${input.name}". Its id or handle may already exist.`,
            cause,
          }),
      ),
    );
    if (saved.length === 0)
      return yield* new RoomError({
        code: "conflict",
        message: "This role handle is already in use.",
      });
    const [row] = yield* sql<RoleRow>`SELECT * FROM room_roles WHERE role_id = ${roleId}`.pipe(
      Effect.mapError(asRoomError("read")),
    );
    if (row === undefined) {
      return yield* new RoomError({
        code: "not_found",
        message: `Role ${roleId} was not saved.`,
      });
    }
    return decode(row);
  });

  const remove = Effect.fn("RoomRoles.remove")(function* (roleId: RoomRoleId) {
    yield* sql`DELETE FROM room_roles WHERE role_id = ${roleId}`.pipe(
      Effect.mapError(asRoomError("delete")),
    );
  });

  const snapshot = Effect.fn("RoomRoles.snapshot")(function* (roleId: RoomRoleId) {
    const [row] = yield* sql<RoleRow>`SELECT * FROM room_roles WHERE role_id = ${roleId}`.pipe(
      Effect.mapError(asRoomError("read")),
    );
    return row === undefined ? null : decode(row);
  });

  return RoomRoleStore.of({ list, save, remove, snapshot });
});

export const layer = Layer.effect(RoomRoleStore, make);
