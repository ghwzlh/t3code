import type { RoomMember, RoomMemberAction } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { Button } from "../ui/button";
import { RoomActivityDot, RoomAvatar, RoomEnvironmentTag } from "./RoomAvatar";
import type { RoomMemberActivity } from "@t3tools/client-runtime/state/room-visuals";

export function RoomMemberCard({
  member,
  activity,
  environmentLabel,
  onAction,
  onOpenThread,
  disabled,
}: {
  readonly member: RoomMember;
  readonly activity: RoomMemberActivity;
  readonly environmentLabel?: string | undefined;
  readonly onAction: (action: RoomMemberAction) => void;
  readonly onOpenThread: () => void;
  readonly disabled?: boolean | undefined;
}) {
  const gt = useGT();
  return (
    <div
      data-room-member-card={member.id}
      className="flex min-w-0 items-center gap-2 rounded-lg border border-border px-2 py-1.5"
    >
      <RoomAvatar
        name={member.role.name}
        handle={member.role.handle}
        avatar={member.role.avatar}
        accentColor={member.role.accentColor}
        providerInstanceId={member.role.providerInstanceId}
        size={28}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-sm font-medium">{member.role.name}</span>
          <span className="truncate text-xs text-muted-foreground">@{member.role.handle}</span>
          <RoomActivityDot activity={activity} />
        </span>
        <span className="flex min-w-0 items-center gap-1 text-3xs text-muted-foreground">
          <span>@{member.role.handle}</span>
          {environmentLabel === undefined ? null : <RoomEnvironmentTag label={environmentLabel} />}
          <span>{gt`turns use this role snapshot`}</span>
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <Button size="xs" variant="ghost" disabled={disabled} onClick={onOpenThread}>
          {gt`Open`}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={disabled}
          aria-label={
            member.status === "muted"
              ? gt`Unmute ${{ name: member.role.name }}`
              : gt`Mute ${{ name: member.role.name }}`
          }
          onClick={() => onAction(member.status === "muted" ? "unmute" : "mute")}
        >
          {member.status === "muted" ? gt`Unmute` : gt`Mute`}
        </Button>
        {member.status === "muted" ? null : (
          <Button
            size="xs"
            variant="ghost"
            disabled={disabled}
            onClick={() => onAction("takeover")}
          >
            {gt`Take over`}
          </Button>
        )}
        <Button
          size="xs"
          variant="ghost"
          disabled={disabled}
          aria-label={gt`Remove ${{ name: member.role.name }}`}
          onClick={() => onAction("remove")}
        >
          {gt`Remove`}
        </Button>
      </div>
    </div>
  );
}
