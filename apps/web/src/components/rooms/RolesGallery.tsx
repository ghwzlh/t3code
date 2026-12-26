import {
  ROOM_STARTER_ROLES,
  roomRoleDisplay,
  type RoomStarterRole,
} from "@t3tools/client-runtime/state/room-visuals";
import { roomAccentHex, type RoomRole } from "@t3tools/contracts/rooms";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ServerProvider } from "@t3tools/contracts/server";
import { ArrowRightIcon, PencilIcon, PlusIcon, UsersIcon } from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { useId, useState, type ReactNode } from "react";

import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Button } from "../ui/button";
import { roleAvatar, RolePortrait } from "./RoomAvatar";

export function RoleCover({
  name,
  avatar,
  accentColor,
  description,
  children,
}: {
  readonly name: string;
  readonly avatar: number;
  readonly accentColor: string;
  readonly description?: string | undefined;
  readonly children?: ReactNode;
}) {
  const patternId = useId();
  const tint = roomAccentHex(accentColor);
  return (
    <div
      style={{
        backgroundImage: `radial-gradient(ellipse at 52% 40%, ${tint}42, transparent 72%), radial-gradient(ellipse at top right, #80c8ef26, transparent 65%), radial-gradient(ellipse at top left, #eb96ac1a, transparent 60%), linear-gradient(155deg, transparent, ${tint}22)`,
      }}
      className="relative isolate flex min-w-0 flex-1 flex-col items-center justify-center overflow-hidden bg-card px-5 pt-12 pb-7 text-center"
    >
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 size-full mask-b-from-10% mask-b-to-95% opacity-7"
      >
        <defs>
          <pattern id={patternId} width="15" height="15" patternUnits="userSpaceOnUse">
            <circle cx="7.5" cy="7.5" r="0.95" fill="currentColor" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${patternId})`} />
      </svg>
      {children}
      <span className="flex rounded-3xl bg-white/85 p-1.5 shadow-lg shadow-black/15 ring-1 ring-black/4 dark:bg-white/30">
        <RolePortrait avatar={avatar} size={82} />
      </span>
      <span className="mt-4 line-clamp-2 max-w-full text-lg font-semibold tracking-tight wrap-anywhere">
        {name}
      </span>
      {description !== undefined && (
        <span className="mt-1 line-clamp-3 min-h-10 text-sm leading-5 text-pretty text-muted-foreground wrap-anywhere">
          {description}
        </span>
      )}
    </div>
  );
}

export function RolesGallery({
  environmentId,
  roles,
  onEdit,
  onInstallStarters,
  canManage,
  onTemplate,
  onStart,
  providers = [],
  busy = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly roles: ReadonlyArray<RoomRole>;
  readonly onEdit: (role: RoomRole) => void;
  readonly onInstallStarters: () => void;
  readonly canManage: boolean;
  readonly onTemplate?: (starter: RoomStarterRole) => void;
  readonly onStart?: ((role: RoomRole) => void) | undefined;
  readonly providers?: ReadonlyArray<ServerProvider>;
  readonly busy?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [showLibrary, setShowLibrary] = useState(false);
  const library = canManage && (showLibrary || roles.length === 0);
  const hasMissing = ROOM_STARTER_ROLES.some(
    (starter) =>
      !roles.some((role) => role.handle === starter.handle || role.id === starter.handle),
  );
  const cards = library ? ROOM_STARTER_ROLES : roles;
  return (
    <div data-roles-environment={environmentId} className="@container space-y-5">
      {canManage && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex max-w-full items-center rounded-full border border-border/70 bg-muted/25 p-1 text-sm font-medium">
            {[false, true].map((value) => (
              <button
                key={String(value)}
                type="button"
                disabled={!value && !roles.length}
                aria-pressed={value === library}
                onClick={() => setShowLibrary(value)}
                className="cursor-pointer rounded-full px-3 py-1.5 text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-border/50 disabled:cursor-default"
              >
                {value ? (
                  gt`Role library`
                ) : (
                  <>
                    {gt`My roles`}{" "}
                    <span className="ml-1 text-xs tabular-nums opacity-70">{roles.length}</span>
                  </>
                )}
              </button>
            ))}
          </div>
          {hasMissing && (
            <Button
              size="sm-pill"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setShowLibrary(false);
                onInstallStarters();
              }}
            >
              <UsersIcon />
              {gt`Add starter roles`}
            </Button>
          )}
        </div>
      )}
      {cards.length === 0 && <p className="text-sm text-muted-foreground">{gt`No roles yet.`}</p>}
      <div className="grid grid-cols-1 gap-5 @min-[32rem]:grid-cols-2 @min-[49rem]:grid-cols-3">
        {cards.map((card) => {
          const role =
            "id" in card
              ? card
              : roles.find((item) => item.handle === card.handle || item.id === card.handle);
          const display = roomRoleDisplay(card, m);
          const provider = providers.find((item) => item.instanceId === role?.providerInstanceId);
          const model = provider?.models.find((item) => item.slug === role?.modelSelection.model);
          const edit = () => {
            if (role) onEdit(role);
            else if (!("id" in card)) {
              setShowLibrary(false);
              onTemplate?.(card);
            }
          };
          const canStart = !library && onStart && role;
          return (
            <article
              key={card.handle}
              className="flex min-w-0 flex-col overflow-hidden rounded-3xl border border-border/60 bg-card shadow-md shadow-black/5 transition-shadow hover:shadow-lg hover:shadow-black/10"
            >
              <button
                type="button"
                className="flex flex-1 cursor-pointer flex-col items-stretch text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                aria-label={role ? gt`Edit ${{ name: display.name }}` : display.name}
                disabled={busy}
                onClick={edit}
              >
                <RoleCover
                  name={display.name}
                  description={display.description}
                  accentColor={card.accentColor}
                  avatar={card.avatar ?? roleAvatar(card.handle)}
                >
                  <span className="absolute top-3 right-3 rounded-lg bg-background/75 p-1.5 text-muted-foreground shadow-xs">
                    {role ? <PencilIcon className="size-3.5" /> : <PlusIcon className="size-3.5" />}
                  </span>
                </RoleCover>
              </button>
              <button
                type="button"
                onClick={canStart ? () => onStart(role) : edit}
                disabled={busy}
                className="flex min-h-11 cursor-pointer items-center justify-between gap-3 border-t border-border/40 bg-muted/20 px-4 py-2 text-xs hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                  {!library && provider && (
                    <ProviderInstanceIcon
                      driverKind={provider.driver}
                      displayName={provider.displayName ?? provider.instanceId}
                      size="compact"
                    />
                  )}
                  <span className="truncate">
                    {library ? `@${card.handle}` : (model?.name ?? role?.modelSelection.model)}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1 font-semibold">
                  {canStart ? gt`Start chat` : role ? gt`Edit role` : gt`Use template`}
                  <ArrowRightIcon className="size-3.5" />
                </span>
              </button>
            </article>
          );
        })}
      </div>
    </div>
  );
}
