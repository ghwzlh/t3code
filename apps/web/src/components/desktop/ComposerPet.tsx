import { useEffect, useRef, useState } from "react";
import { useGT, useMessages } from "gt-react";
import * as Schema from "effect/Schema";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useNavigate } from "@tanstack/react-router";
import { Settings2Icon } from "lucide-react";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useQuietThreadShell, useQuietThreadShells } from "../../state/entities";
import { isElectron } from "../../env";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { useEnvironmentProviders } from "../../state/environments";
import { importPetImage, usePetLibrary, type PetEntry } from "./petLibrary";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { desktopActivity, desktopActivityLabel } from "./desktopActivity";
import { PetRequestDialog, PetProjectImageImport } from "./PetCreation";
import { bundledPets, providerPet, resolvePet } from "./petCatalog";
import { createPetStage, type PetAgent, type PetScene } from "./petStage";
import "./pets.css";

const PetPosition = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 }));
const PetKinds = Schema.Record(Schema.String, Schema.String);
const ChildLimit = Schema.Number.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 1, maximum: 10 }),
);
type PetProps = {
  threadRef: ScopedThreadRef;
  projectId: ProjectId | null;
  workspaceCwd: string | null;
  contextUsedPercentage: number | null;
  compacting: boolean;
  providerInstanceId: ProviderInstanceId | undefined;
  onGenerate: (request: string) => void;
};

export function ComposerPet(props: PetProps) {
  const { threadRef } = props;
  const thread = useQuietThreadShell(threadRef);
  const enabled = useEnvironmentSettings(
    threadRef.environmentId,
    (settings) =>
      resolveProjectSettings(settings, thread?.projectId ?? props.projectId).settings
        .desktopPetsEnabled,
  );
  return isElectron && enabled ? (
    <Pet key={threadRef.environmentId + threadRef.threadId} {...props} />
  ) : null;
}

function Pet({
  threadRef,
  onGenerate,
  contextUsedPercentage,
  compacting,
  providerInstanceId,
  projectId,
  workspaceCwd,
}: PetProps) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [quiet, setQuiet] = useLocalStorage("t3code:pets:quiet", false, Schema.Boolean);
  const thread = useQuietThreadShell(threadRef);
  const threads = useQuietThreadShells();
  const providers = useEnvironmentProviders();
  const provider = JSON.stringify([
    threadRef.environmentId,
    thread?.providerInstanceId ?? providerInstanceId ?? "default",
  ]);
  const [library, saveLibrary] = usePetLibrary();
  const [childLimit, setChildLimit] = useLocalStorage("t3code:pets:child-limit", 3, ChildLimit);
  const [position, setPosition] = useLocalStorage("t3code:pets:position", 85, PetPosition);
  const [kinds, setKinds] = useLocalStorage(
    "t3code:pets:kinds",
    {} as Readonly<Record<string, string>>,
    PetKinds,
  );
  const defaultKind = (instanceId: string | undefined) =>
    providerPet(
      providers.get(threadRef.environmentId)?.find((entry) => entry.instanceId === instanceId)
        ?.driver,
    );
  const kind = resolvePet(
    kinds[provider] ?? defaultKind(thread?.providerInstanceId ?? providerInstanceId),
    library,
  ).id;
  const selectedPet = library.find((pet) => pet.id === kind);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const menuAnchor = useRef<HTMLButtonElement>(null);
  const controller = useRef<ReturnType<typeof createPetStage> | null>(null);
  const status = thread ? desktopActivity(thread) : "ready";
  const stateLabel = desktopActivityLabel(status, m);
  const makeAgent = (child: EnvironmentThreadShell): PetAgent => {
    const activity = desktopActivity(child);
    const finished =
      child.latestRun !== null &&
      ["completed", "failed", "cancelled", "interrupted"].includes(child.latestRun.status);
    const id = kinds[JSON.stringify([child.environmentId, child.providerInstanceId ?? "default"])];
    return {
      id: child.id,
      appearance: resolvePet(id ?? defaultKind(child.providerInstanceId), library),
      label: child.title + ": " + desktopActivityLabel(activity, m),
      mood:
        activity === "working" || activity === "preparing"
          ? "working"
          : activity === "approval"
            ? "review"
            : ["input", "request", "waiting", "limited"].includes(activity)
              ? "waiting"
              : activity === "failed"
                ? "failed"
                : "idle",
      active:
        ["approval", "input", "request"].includes(activity) ||
        (!finished && !["ready", "completed", "failed"].includes(activity)),
      completion: child.latestRun?.completedAt ?? null,
      successful: child.latestRun?.status === "completed",
      attention: ["approval", "input", "request"].includes(activity),
      open: () => {
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams({
            environmentId: child.environmentId,
            threadId: child.id,
          }),
        });
      },
    };
  };
  const children = threads
    .filter(
      (child) =>
        child.environmentId === threadRef.environmentId &&
        child.lineage.parentThreadId === threadRef.threadId &&
        child.lineage.relationshipToParent === "subagent" &&
        !child.deletedAt &&
        !child.archivedAt,
    )
    .map(makeAgent);
  const inferredCount = Math.max(
    0,
    (thread?.runningSubagentCount ?? 0) - children.filter((child) => child.active).length,
  );
  const main: PetAgent = {
    ...(thread
      ? makeAgent(thread)
      : {
          id: threadRef.threadId,
          mood: "idle",
          active: false,
          completion: null,
          successful: false,
          attention: false,
          open: undefined,
        }),
    appearance: resolvePet(kind, library),
    label: gt`Desktop pet: ${{ status: stateLabel }}`,
  };
  const scene: PetScene = {
    key: JSON.stringify([threadRef.environmentId, threadRef.threadId]),
    main,
    children: [
      ...children,
      ...Array.from({ length: Math.min(inferredCount, childLimit) }, (_, i) => ({
        ...main,
        id: "inferred:" + i,
        label: gt`Working subagent`,
        mood: "working" as const,
        active: true,
        completion: null,
        attention: false,
        open: undefined,
      })),
    ],
    unseatedCount: Math.max(0, inferredCount - childLimit),
    limit: childLimit,
    position,
    quiet,
    reduced: reducedMotion,
    menuOpen: open,
    fill: (contextUsedPercentage ?? 0) / 100,
    compacting,
    hint: gt`Click to jump. Drag to move or bump another pet. Right-click for settings.`,
  };
  const savePosition = useStableCallback(setPosition);
  const openMenu = useStableCallback(() => setOpen(true));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the imperative sprite stage owns DOM animation and native pointer/visibility listeners
  useEffect(() => {
    if (!stage.current || !menuAnchor.current) return;
    const instance = createPetStage(stage.current, menuAnchor.current, {
      position: savePosition,
      menu: openMenu,
    });
    controller.current = instance;
    return () => {
      instance.dispose();
      controller.current = null;
    };
  }, [savePosition, openMenu]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize agent snapshots and device motion preferences with the external animation controller
  useEffect(() => {
    controller.current?.update(scene);
  }, [scene]);
  const loadImage = async (file: File | undefined) => {
    if (!file) return;
    const pet = await importPetImage(file);
    saveLibrary([...library, pet]);
    setKinds((current) => ({ ...current, [provider]: pet.id }));
    setError(null);
  };
  const changePet = (patch: Partial<PetEntry>) => {
    try {
      saveLibrary(library.map((pet) => (pet.id === kind ? { ...pet, ...patch } : pet)));
      setError(null);
    } catch {
      setError(gt`The pet could not be saved. Remove an unused pet or use a smaller image.`);
    }
  };
  return (
    <div
      className="group/pets pointer-events-none absolute inset-x-0 top-0 z-20 h-0 overflow-visible"
      data-desktop-pets
    >
      <div
        ref={stage}
        className="pointer-events-none absolute inset-x-0 top-0 h-0 overflow-visible"
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              ref={menuAnchor}
              type="button"
              className="pointer-events-auto absolute bottom-14 flex size-5 items-center justify-center rounded bg-popover text-muted-foreground opacity-0 shadow-sm transition-opacity group-hover/pets:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring data-popup-open:opacity-100 motion-reduce:transition-none"
              aria-label={gt`Pet settings`}
            />
          }
        >
          <Settings2Icon className="size-3" />
        </PopoverTrigger>
        <PopoverPopup side="top" align="center">
          <div className="flex max-h-96 max-w-72 flex-col gap-2 overflow-y-auto">
            <p className="text-sm font-medium">{stateLabel}</p>
            <Button size="sm" variant="outline" onClick={() => setQuiet(!quiet)}>
              {quiet ? gt`Enable pet motion` : gt`Quiet mode`}
            </Button>
            <div className="flex gap-1">
              {bundledPets.map((choice) => (
                <Button
                  key={choice.id}
                  size="sm"
                  variant={choice.id === kind ? "default" : "outline"}
                  onClick={() => {
                    setKinds((current) => ({ ...current, [provider]: choice.id }));
                  }}
                >
                  {choice.name}
                </Button>
              ))}
            </div>
            {library.map((pet) => (
              <Button
                key={pet.id}
                size="sm"
                variant={kind === pet.id ? "default" : "outline"}
                onClick={() => setKinds((current) => ({ ...current, [provider]: pet.id }))}
              >
                {pet.name}
              </Button>
            ))}
            {selectedPet ? (
              <>
                <Input
                  aria-label={gt`Pet name`}
                  value={selectedPet.name}
                  maxLength={80}
                  onChange={(event) => changePet({ name: event.currentTarget.value })}
                />
                <label className="flex items-center justify-between gap-2 text-xs">
                  {gt`Scale`}
                  <input
                    aria-label={gt`Scale`}
                    type="range"
                    min={0.5}
                    max={2}
                    step={0.1}
                    value={selectedPet.scale}
                    onChange={(event) => changePet({ scale: Number(event.currentTarget.value) })}
                  />
                </label>
                <label className="flex items-center justify-between gap-2 text-xs">
                  {gt`Pixel art`}
                  <Switch
                    checked={selectedPet.pixel}
                    onCheckedChange={(pixel) => changePet({ pixel })}
                  />
                </label>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    try {
                      saveLibrary(library.filter((pet) => pet.id !== kind));
                      setKinds((current) => ({
                        ...current,
                        [provider]: defaultKind(thread?.providerInstanceId),
                      }));
                    } catch {
                      setError(gt`The pet could not be removed.`);
                    }
                  }}
                >{gt`Delete pet`}</Button>
              </>
            ) : null}
            <label className="flex items-center justify-between gap-2 text-xs">
              {gt`Maximum subagent pets`}
              <input
                aria-label={gt`Maximum subagent pets`}
                type="range"
                min={1}
                max={10}
                step={1}
                value={childLimit}
                onChange={(event) => setChildLimit(Number(event.currentTarget.value))}
              />
              <span>{childLimit}</span>
            </label>
            <Button
              size="sm"
              variant="outline"
              onClick={() => fileInput.current?.click()}
            >{gt`Import pet image`}</Button>
            <p className="text-xs text-muted-foreground">{gt`Import PNG, WebP, or JPEG up to 8 MB. Sprite sheets use 8 × 11 cells (1536 × 2288). Up to 10 pets are stored on this device.`}</p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setCreating(true);
                setOpen(false);
              }}
            >{gt`Create a pet with your agent`}</Button>
            <PetProjectImageImport
              environmentId={threadRef.environmentId}
              threadId={thread ? threadRef.threadId : null}
              workspaceCwd={workspaceCwd}
              onImport={loadImage}
            />
            {error ? (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </div>
        </PopoverPopup>
      </Popover>
      <PetRequestDialog
        open={creating}
        onOpenChange={setCreating}
        environmentId={threadRef.environmentId}
        projectId={projectId}
        onPrepare={onGenerate}
      />
      <input
        ref={fileInput}
        type="file"
        accept="image/png,image/webp,image/jpeg"
        className="hidden"
        aria-label={gt`Pet image`}
        onChange={(event) => {
          void loadImage(event.currentTarget.files?.[0]).catch(() =>
            setError(gt`The pet could not be saved. Remove an unused pet or use a smaller image.`),
          );
          event.currentTarget.value = "";
        }}
      />
    </div>
  );
}
