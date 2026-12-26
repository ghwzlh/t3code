import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  ROOM_STARTER_ROLES,
  roomRoleDisplay,
  type RoomStarterRole,
} from "@t3tools/client-runtime/state/room-visuals";
import { useAtomValue } from "@effect/atom-react";
import {
  ROOM_AVATAR_COUNT,
  ROOM_INSTRUCTIONS_MAX_BYTES,
  ROOM_ACCENT_COLORS,
  roomAccentHex,
} from "@t3tools/contracts/rooms";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RoomRole, RoomRoleSaveInput } from "@t3tools/contracts/rooms";
import { createModelSelection } from "@t3tools/shared/model";
import { Maximize2Icon, Minimize2Icon, RefreshCwIcon } from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { deleteRoomRole, saveRoomRole } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { TraitsPicker } from "../chat/TraitsPicker";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { roleAvatar, RolePortrait } from "./RoomAvatar";
import { RoleCover } from "./RolesGallery";

export interface RoleProviderOption {
  readonly displayName?: string | undefined;
  readonly instanceId: ProviderInstanceId;
  readonly models: ReadonlyArray<{
    readonly slug: string;
    readonly name?: string;
    readonly isDefault?: boolean | undefined;
  }>;
}

export function RoleEditorDialog({
  environmentId,
  open,
  role,
  template,
  providers: providersOverride,
  onOpenChange,
  onSave,
  onDelete,
  canSave: canSaveOverride,
}: {
  readonly environmentId: EnvironmentId;
  readonly open: boolean;
  readonly template?: RoomStarterRole | undefined;
  readonly role?: RoomRole | undefined;
  readonly providers?: ReadonlyArray<RoleProviderOption> | undefined;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave?: ((input: RoomRoleSaveInput) => void | Promise<void>) | undefined;
  readonly onDelete?: ((role: RoomRole) => void | Promise<void>) | undefined;
  readonly canSave?: boolean | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const saveRole = useAtomCommand(saveRoomRole);
  const removeRole = useAtomCommand(deleteRoomRole);
  const permission = useAtomValue(saveRoomRole.permissionAtom(environmentId));
  const canSave = canSaveOverride ?? (onSave !== undefined || permission);
  const environmentProviders =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const providers =
    providersOverride ??
    environmentProviders.filter(
      (provider) => provider.enabled && provider.installed && provider.models.length > 0,
    );
  const firstProvider = providers[0];
  const source = role ?? template;
  const display = source && roomRoleDisplay(source, m);
  const [avatar, setAvatar] = useState(source?.avatar ?? roleAvatar(source?.handle ?? ""));
  const [expanded, setExpanded] = useState(false);
  const [showAvatars, setShowAvatars] = useState(false);
  const [preview, setPreview] = useState(false);
  const [beforeTemplate, setBeforeTemplate] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canDelete = useAtomValue(deleteRoomRole.permissionAtom(environmentId));
  const [editedName, setName] = useState<string>();
  const name = editedName ?? display?.name ?? "";
  const [handle, setHandle] = useState(source?.handle ?? "");
  const [editedDescription, setDescription] = useState<string>();
  const description = editedDescription ?? display?.description ?? "";
  const [instructions, setInstructions] = useState(source?.instructions ?? "");
  const [accentColor, setAccentColor] = useState(source?.accentColor ?? "sage");
  const [providerId, setProviderId] = useState<string>(
    role?.providerInstanceId ?? firstProvider?.instanceId ?? "",
  );
  const [options, setOptions] = useState(role?.modelSelection.options);
  const [model, setModel] = useState(role?.modelSelection.model ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const provider =
    providers.find((candidate) => candidate.instanceId === providerId) ??
    (providerId ? undefined : firstProvider);
  const activeProvider = environmentProviders.find(
    (item) => item.instanceId === provider?.instanceId,
  );
  const models = provider?.models ?? [];
  const selectedModel =
    model || models.find((item) => item.isDefault)?.slug || models[0]?.slug || "";
  const validHandle = /^[a-z][a-z0-9_-]{0,31}$/u.test(handle.trim());
  const disabled =
    !canSave || saving || !name.trim() || !validHandle || !provider || !selectedModel;
  const starter = ROOM_STARTER_ROLES.find((item) => item.handle === (role?.handle ?? handle));
  const tooLong = new TextEncoder().encode(instructions).length > ROOM_INSTRUCTIONS_MAX_BYTES;

  const save = async () => {
    if (disabled || provider === undefined) return;
    const input: RoomRoleSaveInput = {
      ...(role === undefined ? {} : { roleId: role.id }),
      name: (editedName ?? source?.name ?? "").trim(),
      handle: handle.trim(),
      description: editedDescription ?? source?.description ?? "",
      instructions,
      avatar,
      accentColor,
      providerInstanceId: provider.instanceId,
      modelSelection: createModelSelection(provider.instanceId, selectedModel, options),
      runtimeMode: role?.runtimeMode ?? "auto",
      interactionMode: role?.interactionMode ?? "default",
    };
    setSaving(true);
    setError(null);
    if (onSave !== undefined) {
      try {
        await onSave(input);
        onOpenChange(false);
      } catch (cause) {
        setError(thrownErrorMessage(cause, m) ?? String(cause));
      }
      setSaving(false);
      return;
    }
    const result = await saveRole({ environmentId, input });
    if (result._tag === "Success") {
      onOpenChange(false);
    } else {
      setError(formatEnvironmentQueryError(result.cause, m));
    }
    setSaving(false);
  };

  const remove = async () => {
    if (!role || !canDelete || saving) return;
    setSaving(true);
    if (onDelete) {
      try {
        await onDelete(role);
        onOpenChange(false);
      } catch (cause) {
        setError(thrownErrorMessage(cause, m) ?? String(cause));
      }
      setSaving(false);
      return;
    }
    const result = await removeRole({ environmentId, input: { roleId: role.id } });
    if (result._tag === "Success") {
      onOpenChange(false);
    } else {
      setError(formatEnvironmentQueryError(result.cause, m));
    }
    setSaving(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{role === undefined ? gt`New role` : gt`Edit role`}</DialogTitle>
          <DialogDescription>{gt`A role is the name, face, and instructions a room member runs with.`}</DialogDescription>
        </DialogHeader>
        <DialogPanel scrollFade={false}>
          <div className="grid min-w-0 items-start gap-5 md:grid-cols-[16rem_minmax(0,1fr)]">
            {!expanded && (
              <div className="grid min-w-0 gap-4 md:sticky md:top-1" data-testid="role-preview">
                <div className="flex min-h-52 overflow-hidden rounded-2xl border border-border/70 shadow-sm max-md:min-h-40">
                  <RoleCover
                    name={name.trim() || gt`Untitled role`}
                    avatar={avatar}
                    accentColor={accentColor}
                  >
                    <div className="absolute top-2 right-2">
                      <Button
                        size="icon-sm"
                        variant="glass"
                        aria-label={gt`Change avatar`}
                        onClick={() => setAvatar((avatar + 1) % ROOM_AVATAR_COUNT)}
                      >
                        <RefreshCwIcon />
                      </Button>
                    </div>
                    <span className="mt-0.5 max-w-full order-last truncate text-xs text-muted-foreground">
                      @{handle || gt`handle`}
                    </span>
                  </RoleCover>
                </div>
                <div className="flex items-center justify-between md:hidden">
                  <span className="text-sm font-medium">{gt`Avatar`}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-expanded={showAvatars}
                    onClick={() => setShowAvatars(!showAvatars)}
                  >
                    {showAvatars ? gt`Collapse` : gt`Change avatar`}
                  </Button>
                </div>
                <fieldset className={cn("min-w-0", !showAvatars && "max-md:hidden")}>
                  <legend className="mb-2.5 text-xs font-semibold text-muted-foreground max-md:sr-only">{gt`Avatar`}</legend>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(3rem,1fr))] justify-items-center gap-y-2.5 md:grid-cols-5">
                    {Array.from({ length: ROOM_AVATAR_COUNT }, (_, index) => (
                      <button
                        key={index}
                        type="button"
                        aria-pressed={avatar === index}
                        aria-label={gt`Avatar ${{ number: index + 1 }}`}
                        className="flex cursor-pointer rounded-xl bg-card p-1 shadow-xs ring-1 ring-border/70 hover:ring-foreground/40 aria-pressed:ring-2 aria-pressed:ring-foreground/70 aria-pressed:ring-inset"
                        onClick={() => setAvatar(index)}
                      >
                        <RolePortrait avatar={index} size={35} />
                      </button>
                    ))}
                  </div>
                </fieldset>
                <fieldset className="min-w-0">
                  <legend className="mb-2.5 text-xs font-semibold text-muted-foreground">{gt`Accent`}</legend>
                  <div className="flex justify-between rounded-xl border border-border/60 bg-muted/25 p-2.5">
                    {ROOM_ACCENT_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        aria-label={color}
                        aria-pressed={accentColor === color}
                        className="flex size-8 cursor-pointer items-center justify-center rounded-xl shadow-sm aria-pressed:ring-2 aria-pressed:ring-current aria-pressed:ring-inset"
                        style={{
                          color: roomAccentHex(color),
                        }}
                        onClick={() => setAccentColor(color)}
                      >
                        <span className="size-6 rounded-lg bg-current bg-linear-to-br from-white/65 via-transparent to-black/20 shadow-sm ring-1 ring-black/10 ring-inset" />
                      </button>
                    ))}
                  </div>
                </fieldset>
              </div>
            )}
            <div className={cn("grid min-w-0 gap-4", expanded && "col-span-full")}>
              {!expanded && (
                <>
                  <section className="grid min-w-0 gap-3 rounded-2xl border border-border/70 bg-card/60 p-4 shadow-xs">
                    <h3 className="text-xs font-semibold text-muted-foreground">{gt`Identity`}</h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="grid min-w-0 gap-1.5 text-sm font-medium">
                        {gt`Name`}
                        <Input
                          aria-label={gt`Name`}
                          maxLength={80}
                          value={name}
                          onChange={(event) => setName(event.currentTarget.value)}
                        />
                      </label>
                      <label className="grid min-w-0 gap-1.5 text-sm font-medium">
                        {gt`Handle`}
                        <Input
                          aria-label={gt`Handle`}
                          maxLength={32}
                          aria-invalid={!!handle && !validHandle}
                          value={handle}
                          onChange={(event) => setHandle(event.currentTarget.value)}
                        />
                      </label>
                    </div>
                    {handle && !validHandle && (
                      <p
                        role="alert"
                        className="text-xs text-destructive"
                      >{gt`Start with a lowercase letter. Use lowercase letters, numbers, hyphens or underscores.`}</p>
                    )}
                    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
                      {gt`Description`}
                      <Textarea
                        rows={2}
                        maxLength={500}
                        aria-label={gt`Description`}
                        value={description}
                        onChange={(event) => setDescription(event.currentTarget.value)}
                      />
                    </label>
                  </section>
                  <section className="grid min-w-0 gap-3 rounded-2xl border border-border/70 bg-card/60 p-4 shadow-xs sm:grid-cols-2">
                    <div className="grid min-w-0 gap-1.5 text-sm font-medium">
                      {gt`Provider`}
                      <Select
                        value={provider?.instanceId ?? ""}
                        onValueChange={(value) => {
                          if (value && value !== provider?.instanceId) {
                            setOptions(undefined);
                            setProviderId(value);
                            setModel("");
                          }
                        }}
                      >
                        <SelectTrigger aria-label={gt`Provider`}>
                          <span className="truncate">
                            {provider?.displayName ?? provider?.instanceId ?? gt`No provider`}
                          </span>
                        </SelectTrigger>
                        <SelectPopup>
                          {providers.map((item) => (
                            <SelectItem key={item.instanceId} value={item.instanceId}>
                              {item.displayName ?? item.instanceId}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                    <div className="grid min-w-0 gap-1.5 text-sm font-medium">
                      {gt`Model`}
                      <Select
                        value={selectedModel}
                        disabled={!models.length}
                        onValueChange={(value) => {
                          if (value && value !== selectedModel) {
                            setModel(value);
                            setOptions(undefined);
                          }
                        }}
                      >
                        <SelectTrigger aria-label={gt`Model`}>
                          <span className="truncate">
                            {models.find((item) => item.slug === selectedModel)?.name ??
                              selectedModel}
                          </span>
                        </SelectTrigger>
                        <SelectPopup>
                          {models.map((item) => (
                            <SelectItem key={item.slug} value={item.slug}>
                              {item.name ?? item.slug}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                    {activeProvider && (
                      <TraitsPicker
                        provider={activeProvider.driver}
                        instanceId={activeProvider.instanceId}
                        models={activeProvider.models}
                        model={selectedModel}
                        modelOptions={options}
                        allowPromptInjectedEffort={false}
                        onModelOptionsChange={setOptions}
                        disabled={!canSave || saving}
                      />
                    )}
                  </section>
                </>
              )}
              <section className="grid min-w-0 gap-3 rounded-2xl border border-border/70 bg-card/60 p-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-medium">
                    {gt`Instructions`}
                    <span className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">{gt`Markdown`}</span>
                  </h3>
                  <div className="flex items-center gap-1">
                    {beforeTemplate !== undefined && starter?.instructions === instructions && (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          setInstructions(beforeTemplate);
                          setBeforeTemplate(undefined);
                        }}
                      >{gt`Undo`}</Button>
                    )}
                    {starter && instructions !== starter.instructions && (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          setBeforeTemplate(instructions);
                          setInstructions(starter.instructions);
                          setPreview(false);
                        }}
                      >{gt`Use template`}</Button>
                    )}
                    <Button
                      size="xs"
                      variant="outline"
                      aria-pressed={preview}
                      onClick={() => setPreview(!preview)}
                    >
                      {preview ? gt`Edit` : gt`Preview`}
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={expanded ? gt`Collapse` : gt`Expand`}
                      onClick={() => setExpanded(!expanded)}
                    >
                      {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
                    </Button>
                  </div>
                </div>
                {tooLong && (
                  <p
                    role="alert"
                    className="text-xs text-destructive"
                  >{gt`Only the first 4096 bytes of instructions are sent to the model.`}</p>
                )}
                {preview ? (
                  <div
                    className={cn(
                      "min-w-0 overflow-auto text-sm wrap-anywhere",
                      expanded ? "h-[55dvh]" : "h-44",
                    )}
                  >
                    {instructions ? (
                      <ChatMarkdown text={instructions} cwd={undefined} />
                    ) : (
                      gt`Instructions appear here.`
                    )}
                  </div>
                ) : (
                  <textarea
                    aria-label={gt`Instructions`}
                    value={instructions}
                    spellCheck={false}
                    onChange={(event) => setInstructions(event.currentTarget.value)}
                    className={cn(
                      "w-full resize-none rounded-lg border border-input bg-background p-3 font-mono text-xs leading-relaxed focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      expanded ? "h-[55dvh]" : "h-44",
                    )}
                  />
                )}
              </section>
            </div>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive wrap-anywhere">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          {role && !role.builtIn && canSave && canDelete && (
            <div className="flex flex-wrap gap-2 sm:mr-auto">
              {confirmDelete ? (
                <>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={saving}
                    onClick={() => void remove()}
                  >{gt`Delete role`}</Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirmDelete(false)}
                  >{gt`Cancel`}</Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="ghost-destructive"
                  onClick={() => setConfirmDelete(true)}
                >{gt`Delete role`}</Button>
              )}
            </div>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >{gt`Cancel`}</Button>
          <Button size="sm" disabled={disabled} onClick={() => void save()}>
            {saving ? gt`Saving…` : gt`Save role`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
