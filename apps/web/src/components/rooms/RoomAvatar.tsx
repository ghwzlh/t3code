import { roomAccentHex, type RoomMemberStatus } from "@t3tools/contracts/rooms";
import {
  ROOM_STARTER_ROLES,
  roomGlyphLabel,
  roomRoleDisplay,
  type RoomMemberActivity,
} from "@t3tools/client-runtime/state/room-visuals";
import { useMessages } from "gt-react";
import { BotIcon, UsersIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import { cn } from "../../lib/utils";
import avatars from "./role-avatars.webp";

export function roleAvatar(handle: string) {
  return ROOM_STARTER_ROLES.find((starter) => starter.handle === handle)?.avatar ?? 10;
}

export function RolePortrait({ avatar, size }: { readonly avatar: number; readonly size: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 ring-1 ring-black/10 ring-inset"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.25,
        backgroundSize: `${size * 4}px ${size * 5}px`,
        backgroundImage: `url(${avatars})`,
        backgroundPosition: `${((avatar % 4) * 100) / 3}% ${Math.floor(avatar / 4) * 25}%`,
      }}
    />
  );
}

export interface RoomAvatarProps {
  readonly name: string;
  readonly handle?: string | undefined;
  readonly avatar?: number | undefined;
  readonly accentColor: string;
  readonly providerInstanceId?: string | undefined;
  readonly size?: number;
  readonly framed?: boolean;
  readonly className?: string | undefined;
}

/** Accent-tinted squircle with a role glyph; the provider mark is a corner badge. */
export function RoomAvatar({
  name,
  handle,
  avatar,
  accentColor,
  providerInstanceId,
  size = 24,
  framed = false,
  className,
}: RoomAvatarProps): ReactNode {
  const accent = roomAccentHex(accentColor);
  const portrait =
    avatar ?? ROOM_STARTER_ROLES.find((starter) => starter.handle === handle)?.avatar;
  const label = roomGlyphLabel(name || handle || "?");
  const style = {
    width: size,
    height: size,
    borderRadius: Math.max(6, Math.round(size * 0.28)),
    background: `color-mix(in srgb, ${accent} 16%, transparent)`,
    borderColor: `color-mix(in srgb, ${accent} 38%, transparent)`,
    color: accent,
    boxShadow: framed
      ? `0 0 0 1px color-mix(in srgb, ${accent} 22%, transparent), 0 4px 12px -6px color-mix(in srgb, ${accent} 45%, transparent)`
      : undefined,
    ["--room-accent" as string]: accent,
  } as CSSProperties;
  return (
    <span
      data-room-avatar=""
      data-room-accent={accentColor}
      aria-hidden="true"
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center border font-semibold leading-none",
        className,
      )}
      style={style}
    >
      {portrait === undefined ? (
        <span style={{ fontSize: Math.max(9, Math.round(size * 0.4)) }}>
          {size < 22 ? [...label][0] : label}
        </span>
      ) : (
        <RolePortrait avatar={portrait} size={size - 2} />
      )}
      {providerInstanceId === undefined || size < 22 ? null : (
        <span
          className="absolute -right-0.5 -bottom-0.5 inline-flex items-center justify-center rounded-full border border-background bg-card text-muted-foreground"
          style={{
            width: Math.max(8, Math.round(size * 0.32)),
            height: Math.max(8, Math.round(size * 0.32)),
          }}
        >
          <BotIcon
            style={{
              width: Math.max(6, Math.round(size * 0.2)),
              height: Math.max(6, Math.round(size * 0.2)),
            }}
          />
        </span>
      )}
    </span>
  );
}

export interface RoomAvatarMember {
  readonly id: string;
  readonly name: string;
  readonly handle: string;
  readonly avatar?: number | undefined;
  readonly accentColor: string;
  readonly providerInstanceId: string;
  readonly status: RoomMemberStatus;
}

export function RoomAvatarStack({
  members,
  size = 22,
  max = 3,
  className,
}: {
  readonly members: ReadonlyArray<RoomAvatarMember>;
  readonly size?: number;
  readonly max?: number;
  readonly className?: string | undefined;
}): ReactNode {
  const m = useMessages();
  const shown = members.filter((member) => member.status !== "removed").slice(0, max);
  if (shown.length === 0) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground",
          className,
        )}
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <UsersIcon style={{ width: Math.round(size * 0.6), height: Math.round(size * 0.6) }} />
      </span>
    );
  }
  return (
    <span className={cn("inline-flex shrink-0 items-center", className)} aria-hidden="true">
      {shown.map((member, index) => (
        <span
          key={member.id}
          className="inline-flex items-center justify-center rounded-lg bg-background p-px"
          style={{
            marginLeft: index === 0 ? 0 : -Math.round(size * 0.32),
            zIndex: shown.length - index,
          }}
        >
          <RoomAvatar
            name={roomRoleDisplay(member, m).name}
            handle={member.handle}
            avatar={member.avatar}
            accentColor={member.accentColor}
            providerInstanceId={member.providerInstanceId}
            size={size}
          />
        </span>
      ))}
    </span>
  );
}

const ACTIVITY_CLASS: Readonly<Record<RoomMemberActivity, string>> = {
  "needs-you": "bg-amber-500",
  working: "bg-sky-500",
  failed: "bg-destructive",
  muted: "bg-muted-foreground/40",
  idle: "bg-muted-foreground/50",
};

export function RoomActivityDot({
  activity,
  className,
}: {
  readonly activity: RoomMemberActivity;
  readonly className?: string | undefined;
}): ReactNode {
  return (
    <span
      data-activity={activity}
      aria-hidden="true"
      className={cn(
        "inline-block size-1.5 shrink-0 rounded-full",
        ACTIVITY_CLASS[activity],
        className,
      )}
    />
  );
}

export function RoomEnvironmentTag({ label }: { readonly label: string }): ReactNode {
  return (
    <span className="inline-flex max-w-24 items-center rounded-full border border-border px-1.5 py-px text-3xs text-muted-foreground">
      <span className="truncate">{label}</span>
    </span>
  );
}
