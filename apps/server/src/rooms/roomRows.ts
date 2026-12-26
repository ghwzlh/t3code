import {
  RoomMemberId,
  RoomId,
  RoomRoleSnapshot,
  RoomMessageId,
  type Room,
  type RoomMember,
  type RoomMessage,
} from "@t3tools/contracts/rooms";
import { ThreadId, EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import * as Schema from "effect/Schema";

export interface RoomRow {
  readonly room_id: string;
  readonly project_id: string;
  readonly worktree_path: string | null;
  readonly worktree_branch: string | null;
  readonly title: string;
  readonly objective: string;
  readonly room_thread_id: string;
  readonly status: Room["status"] | "archiving";
  readonly epoch: number;
  readonly turns_used: number;
  readonly max_turns: number;
  readonly max_depth: number;
  readonly coordinator_id: string | null;
  readonly max_targets: number;
  readonly unmentioned_policy: Room["unmentionedPolicy"];
  readonly default_member_id: string | null;
  readonly last_speaker_member_id: string | null;
  readonly pause_reason: string | null;
  readonly finish_requested_by: string | null;
  readonly next_sequence: number;
  readonly memory_content: string;
  readonly memory_version: number;
  readonly memory_updated_at: string;
  readonly memory_updated_by: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface MemberRow {
  readonly member_id: string;
  readonly room_id: string;
  readonly thread_id: string;
  readonly environment_id: string | null;
  readonly role_snapshot_json: string;
  readonly status: RoomMember["status"];
  readonly generation: number;
  readonly unread_from: number;
  readonly last_spoke_at: string | null;
  readonly created_at: string;
}

export interface MessageRow {
  readonly finish_summary?: string | null;
  readonly final_answer?: string | null;
  readonly message_id: string;
  readonly room_id: string;
  readonly sequence: number;
  readonly sender_json: string;
  readonly text: string;
  readonly attachments_json: string | null;
  readonly source_thread_id: string | null;
  readonly source_run_id: string | null;
  readonly through_sequence?: number | null;
  readonly source_message_ids_json: string;
  readonly depth: number;
  readonly created_at: string;
}

export interface DeliveryRow {
  readonly outcome?: string | null;
  readonly recheck?: number;
  readonly delivery_id: string;
  readonly room_id: string;
  readonly member_id: string;
  readonly generation: number;
  readonly epoch: number;
  readonly from_sequence: number;
  readonly through_sequence: number;
  readonly source_message_ids_json: string;
  readonly depth: number;
  readonly envelope: string | null;
  readonly state:
    | "uncertain"
    | "stopping"
    | "interrupting"
    | "interrupted"
    | "pending"
    | "accepted"
    | "completed"
    | "cancelled"
    | "failed";
  readonly attempts: number;
  readonly target_message_id: string;
  readonly target_command_id: string;
  readonly target_run_id: string | null;
  readonly error: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export const decodeSources = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeRoleSnapshot = Schema.decodeUnknownSync(Schema.fromJsonString(RoomRoleSnapshot));
const decodeAttachments = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(ChatAttachment)),
);

export const decodeMember = (row: MemberRow): RoomMember => ({
  id: RoomMemberId.make(row.member_id),
  roomId: RoomId.make(row.room_id),
  threadId: ThreadId.make(row.thread_id),
  ...(row.environment_id === null ? {} : { environmentId: EnvironmentId.make(row.environment_id) }),
  role: decodeRoleSnapshot(row.role_snapshot_json),
  status: row.status,
  generation: Number(row.generation),
  unreadFrom: Number(row.unread_from),
  lastSpokeAt: row.last_spoke_at,
  createdAt: row.created_at,
});

export const decodeMessage = (row: MessageRow): RoomMessage => ({
  id: RoomMessageId.make(row.message_id),
  roomId: RoomId.make(row.room_id),
  sequence: Number(row.sequence),
  sender: JSON.parse(row.sender_json) as RoomMessage["sender"],
  text: row.text,
  ...(row.final_answer ? { finalAnswer: row.final_answer } : {}),
  ...(row.finish_summary ? { finishSummary: row.finish_summary } : {}),
  ...(row.attachments_json === null || row.attachments_json === "[]"
    ? {}
    : { attachments: decodeAttachments(row.attachments_json) }),
  ...(row.source_thread_id === null ? {} : { sourceThreadId: ThreadId.make(row.source_thread_id) }),
  ...(row.source_run_id === null ? {} : { sourceRunId: row.source_run_id }),
  ...(row.through_sequence == null ? {} : { throughSequence: row.through_sequence }),
  sourceMessageIds: (JSON.parse(row.source_message_ids_json) as ReadonlyArray<string>).map((id) =>
    RoomMessageId.make(id),
  ),
  depth: Number(row.depth),
  createdAt: row.created_at,
});

export const roomStatus = (row: Pick<RoomRow, "status">) =>
  row.status === "archiving" ? ("stopping" as const) : row.status;
export const assembleRoom = (
  row: RoomRow,
  members: ReadonlyArray<MemberRow>,
  messages: ReadonlyArray<MessageRow>,
): Room => ({
  id: RoomId.make(row.room_id),
  projectId: row.project_id,
  ...(row.worktree_path === null ? {} : { worktreePath: row.worktree_path }),
  ...(row.worktree_branch === null ? {} : { worktreeBranch: row.worktree_branch }),
  title: row.title,
  objective: row.objective,

  status: roomStatus(row),
  epoch: Number(row.epoch),
  turnsUsed: Number(row.turns_used),
  maxTurns: Number(row.max_turns),
  maxDepth: Number(row.max_depth),
  maxTargets: Number(row.max_targets),
  coordinatorId: row.coordinator_id ? RoomMemberId.make(row.coordinator_id) : null,
  unmentionedPolicy: row.unmentioned_policy,
  ...(row.default_member_id === null
    ? {}
    : { defaultMemberId: RoomMemberId.make(row.default_member_id) }),
  ...(row.last_speaker_member_id === null
    ? {}
    : { lastSpeakerMemberId: RoomMemberId.make(row.last_speaker_member_id) }),
  ...(row.pause_reason === null ? {} : { pauseReason: row.pause_reason }),
  ...(row.finish_requested_by === null
    ? {}
    : { finishRequestedBy: RoomMemberId.make(row.finish_requested_by) }),
  members: members.map(decodeMember),
  memory: {
    content: row.memory_content,
    version: Number(row.memory_version),
    updatedAt: row.memory_updated_at,
    ...(row.memory_updated_by === null
      ? {}
      : { updatedBy: RoomMemberId.make(row.memory_updated_by) }),
  },
  messages: messages.map(decodeMessage),
  nextSequence: Number(row.next_sequence),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});
