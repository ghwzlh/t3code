import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { roomGlyphLabel } from "@t3tools/client-runtime/state/room-visuals";
import {
  BOT_ACCENT_COLORS,
  type BotCreateInput,
  type BotCreateTrigger,
  type BotTemplateSummary,
} from "@t3tools/contracts/bots";
import { roomAccentHex } from "@t3tools/contracts/rooms";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { createModelSelection } from "@t3tools/shared/model";
import * as Cause from "effect/Cause";
import { useGT } from "gt-react";
import { BotIcon, CheckIcon } from "lucide-react";
import { useState } from "react";

import { createBot } from "../../state/bots";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogFooter,
  DialogPopup,
  DialogTitle,
  DialogDescription,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { BotSelect } from "./BotSelect";

export function NewBotDialog({
  environmentId,
  template,
  onCreated,
  onClose,
}: {
  environmentId: EnvironmentId;
  template: BotTemplateSummary | undefined;
  onCreated: (id: string) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId))?.filter(
      (provider) => provider.enabled && provider.installed && provider.models.length > 0,
    ) ?? [];
  const [name, setName] = useState(template?.name ?? "");
  const [description, setDescription] = useState("");
  const [providerId, setProviderId] = useState("");
  const [model, setModel] = useState("");
  const [accentColor, setAccentColor] = useState("sage");
  const [triggerMode, setTriggerMode] = useState<"default" | "manual" | "custom">("default");
  const [triggerRows, setTriggerRows] = useState<
    Record<string, { readonly include: boolean; readonly enabled: boolean; readonly cron: string }>
  >({});
  const [customCron, setCustomCron] = useState("");
  const [customPrompt, setCustomPrompt] = useState("");
  const [customEnabled, setCustomEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const provider = providers.find((item) => item.instanceId === providerId) ?? providers[0];
  const models = provider?.models ?? [];
  const selectedModel =
    model || models.find((item) => item.isDefault)?.slug || models[0]?.slug || "";
  const triggerRow = (schedule: BotTemplateSummary["schedules"][number]) =>
    triggerRows[schedule.id] ?? { include: true, enabled: false, cron: schedule.cron };

  const create = useAtomCommand(createBot);
  const submitCreate = async () => {
    if (provider === undefined || name.trim() === "" || selectedModel === "") return;
    setSaving(true);
    setError(null);
    try {
      let triggers: BotCreateTrigger[] | undefined;
      if (triggerMode === "manual") triggers = [];
      if (triggerMode === "custom") {
        triggers = [];
        for (const schedule of template?.schedules ?? []) {
          const row = triggerRow(schedule);
          if (!row.include) continue;
          triggers.push({
            kind: "schedule",
            templateScheduleId: schedule.id,
            cron: row.cron.trim() || schedule.cron,
            enabled: row.enabled,
          });
        }
        if (customCron.trim() !== "" && customPrompt.trim() !== "") {
          triggers.push({
            kind: "schedule",
            cron: customCron.trim(),
            prompt: customPrompt.trim(),
            what: "Custom schedule",
            enabled: customEnabled,
          });
        }
      }
      const input: BotCreateInput = {
        name: name.trim(),
        description: description.trim(),
        ...(template ? { templateId: template.id } : {}),
        providerInstanceId: provider.instanceId,
        modelSelection: createModelSelection(provider.instanceId, selectedModel),
        runtimeMode: "approval-required",
        interactionMode: "default",
        accentColor,
        ...(triggers === undefined ? {} : { triggers }),
      };
      const result = await create({ environmentId, input });
      if (result._tag !== "Success") throw Cause.squash(result.cause);
      onCreated(result.value.id);
    } catch (cause) {
      setError(thrownErrorMessage(cause) || String(cause));
    } finally {
      setSaving(false);
    }
  };

  const color = roomAccentHex(accentColor);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup showCloseButton={!saving}>
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-24 rounded-t-2xl bg-linear-to-b from-current to-transparent opacity-20 dark:opacity-15"
          style={{ color }}
        />
        <DialogHeader>
          <div className="relative flex items-center gap-3 pr-6">
            <span
              className="flex size-12 shrink-0 items-center justify-center rounded-2xl text-lg font-semibold text-white shadow-xs"
              style={{ backgroundColor: color }}
            >
              {name.trim() ? roomGlyphLabel(name) : <BotIcon className="size-6" />}
            </span>
            <div className="min-w-0">
              <DialogTitle>{gt`New bot`}</DialogTitle>
              <DialogDescription>{template?.name ?? gt`Blank bot`}</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">{gt`Accent`}</span>
            <div className="flex gap-2">
              {BOT_ACCENT_COLORS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-label={value}
                  aria-pressed={accentColor === value}
                  className="flex size-6 cursor-pointer items-center justify-center rounded-full text-white focus-visible:outline-ring aria-pressed:ring-2 aria-pressed:ring-foreground/40 aria-pressed:ring-inset"
                  style={{ backgroundColor: roomAccentHex(value) }}
                  onClick={() => setAccentColor(value)}
                >
                  {accentColor === value && <CheckIcon className="size-4" />}
                </button>
              ))}
            </div>
          </div>
          <label className="grid gap-1.5 text-sm font-medium">
            {gt`Name`}
            <Input
              maxLength={80}
              placeholder={gt`Support helper`}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            {gt`What is it for?`}
            <Textarea
              rows={2}
              placeholder={template?.line}
              maxLength={500}
              value={description}
              onChange={(event) => setDescription(event.currentTarget.value)}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <BotSelect
              label={gt`Agent`}
              value={provider?.instanceId ?? ""}
              options={providers.map((item) => ({
                value: item.instanceId,
                label: item.displayName ?? item.instanceId,
              }))}
              onChange={(value) => {
                setProviderId(value);
                setModel("");
              }}
            />
            <BotSelect
              label={gt`Model`}
              value={selectedModel}
              options={models.map((item) => ({ value: item.slug, label: item.name ?? item.slug }))}
              onChange={setModel}
            />
          </div>
          <div className="space-y-2 border-t border-border/60 pt-4">
            <BotSelect
              label={gt`Trigger timing`}
              value={triggerMode}
              options={[
                { value: "default", label: gt`Default` },
                { value: "manual", label: gt`Manual only` },
                { value: "custom", label: gt`Custom` },
              ]}
              onChange={(value) => {
                if (value === "default" || value === "manual" || value === "custom")
                  setTriggerMode(value);
              }}
            />
            {triggerMode === "default" && template && (
              <p className="text-xs leading-5 text-muted-foreground">{gt`Schedules start turned off. You can set up event automations in the first chat.`}</p>
            )}
            {triggerMode === "custom" && (
              <div className="grid gap-3 rounded-xl bg-muted/50 p-3 text-xs">
                {template?.schedules.map((schedule) => {
                  const row = triggerRow(schedule);
                  const change = (patch: Partial<typeof row>) =>
                    setTriggerRows((current) => ({
                      ...current,
                      [schedule.id]: { ...row, ...patch },
                    }));
                  return (
                    <div key={schedule.id} className="grid gap-2 border-b border-border pb-3">
                      <label className="flex items-center gap-2">
                        <Checkbox
                          checked={row.include}
                          onCheckedChange={(include) => change({ include })}
                        />
                        {schedule.what} ({schedule.when})
                      </label>
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="min-w-32 flex-1">
                          <Input
                            font="mono"
                            aria-label={schedule.what}
                            disabled={!row.include}
                            value={row.cron}
                            onChange={(event) => change({ cron: event.currentTarget.value })}
                          />
                        </div>
                        <label className="flex items-center gap-2">
                          <Checkbox
                            disabled={!row.include}
                            checked={row.enabled}
                            onCheckedChange={(enabled) => change({ enabled })}
                          />
                          {gt`Enable now`}
                        </label>
                      </div>
                    </div>
                  );
                })}
                <label className="grid gap-1.5">
                  {gt`Custom cron`}
                  <Input
                    font="mono"
                    placeholder="0 9 * * 1-5"
                    value={customCron}
                    onChange={(event) => setCustomCron(event.currentTarget.value)}
                  />
                </label>
                <label className="grid gap-1.5">
                  {gt`Custom prompt`}
                  <Input
                    placeholder={gt`What should it do when triggered?`}
                    value={customPrompt}
                    onChange={(event) => setCustomPrompt(event.currentTarget.value)}
                  />
                </label>
                <label className="flex items-center gap-2">
                  <Checkbox checked={customEnabled} onCheckedChange={setCustomEnabled} />
                  {gt`Enable now`}
                </label>
              </div>
            )}
          </div>
        </DialogPanel>
        {error && (
          <p
            role="alert"
            className="max-h-24 shrink-0 overflow-y-auto px-6 pb-3 text-xs text-destructive wrap-anywhere"
          >
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>{gt`Cancel`}</Button>
          <Button
            disabled={saving || !name.trim() || !provider || !selectedModel}
            onClick={() => void submitCreate()}
          >
            {saving ? gt`Creating...` : gt`Create bot`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
