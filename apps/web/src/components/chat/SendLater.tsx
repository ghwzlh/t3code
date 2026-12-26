import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import { useGT, useLocale } from "gt-react";
import { Clock3Icon } from "lucide-react";
import { useState } from "react";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverTrigger, PopoverPopup } from "../ui/popover";
import { toastManager } from "../ui/toast";

export function SendLater({
  disabled,
  onSchedule,
}: {
  disabled: boolean;
  onSchedule: (halfHours: number) => Promise<boolean>;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [hours, setHours] = useState("1");
  const [busy, setBusy] = useState(false);
  const [base, setBase] = useState(0);
  const steps = Number(hours) * 2;
  const valid = Number.isInteger(steps) && steps >= 1 && steps <= 17520;
  const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const unit = new Intl.NumberFormat(locale, { style: "unit", unit: "hour", unitDisplay: "short" });
  const save = async () => {
    if (!valid || busy || disabled) return;
    setBusy(true);
    try {
      if (await onSchedule(steps)) setOpen(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setBase(Date.now());
        setOpen(next);
      }}
    >
      <PopoverTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            disabled={disabled || busy}
            aria-label={gt`Send later`}
            title={gt`Send later`}
          />
        }
      >
        <Clock3Icon className="size-4" />
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" width="sm">
        <div
          className="grid gap-3"
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
              event.preventDefault();
              void save();
            }
          }}
        >
          <div className="flex items-center justify-between gap-2 text-sm font-medium">
            <span>{gt`Send later`}</span>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <div className="w-20">
                <Input
                  type="number"
                  size="sm"
                  min={0.5}
                  step={0.5}
                  max={8760}
                  value={hours}
                  onChange={(event) => setHours(event.currentTarget.value)}
                />
              </div>
              {gt`Hours`}
            </label>
          </div>
          <div className="flex flex-wrap gap-1">
            {[0.5, 1, 2, 5].map((value) => (
              <Button
                type="button"
                key={value}
                size="xs"
                aria-pressed={Number(hours) === value}
                variant={Number(hours) === value ? "secondary" : "outline"}
                onClick={() => setHours(String(value))}
              >
                {unit.format(value)}
              </Button>
            ))}
          </div>
          <div className="text-xs text-muted-foreground" aria-live="polite">
            {valid ? when.format(base + steps * 1_800_000) : gt`Use 30-minute increments.`}
          </div>
          <Button
            type="button"
            size="sm"
            disabled={!valid || busy || disabled}
            onClick={() => void save()}
          >{gt`Schedule message`}</Button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function ThreadSendLater({
  environmentId,
  input,
  onSaved,
}: {
  environmentId: EnvironmentId;
  input: Omit<ScheduledTaskUpsertInput, "title" | "schedule" | "enabled">;
  onSaved: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const allowed = useAtomValue(serverEnvironment.upsertScheduledTask.permissionAtom(environmentId));
  const save = useAtomCommand(serverEnvironment.upsertScheduledTask);
  if (!allowed) return null;
  return (
    <SendLater
      disabled={!input.prompt.trim()}
      onSchedule={async (steps) => {
        const runAt = new Date(Date.now() + steps * 1_800_000).toISOString();
        const result = await save({
          environmentId,
          input: {
            ...input,
            enabled: true,
            title: input.prompt.trim().slice(0, 64).trim(),
            schedule: { type: "once", runAt },
          },
        });
        if (result._tag !== "Success") return false;
        onSaved();
        toastManager.add({
          type: "success",
          title: gt`Message scheduled`,
          description: new Date(runAt).toLocaleString(locale),
        });
        return true;
      }}
    />
  );
}
