import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, Room } from "@t3tools/contracts";
import { useState } from "react";
import { useGT } from "gt-react";

import { updateRoomMemory } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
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
import { Textarea } from "../ui/textarea";

const encoder = new TextEncoder();

export function RoomMemoryDialog({
  environmentId,
  room,
  open,
  onOpenChange,
  onSave,
  canSave: canSaveOverride,
}: {
  readonly environmentId: EnvironmentId;
  readonly room: Room;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave?:
    | ((input: { content: string; expectedVersion: number }) => void | Promise<void>)
    | undefined;
  readonly canSave?: boolean | undefined;
}) {
  const gt = useGT();
  const saveMemory = useAtomCommand(updateRoomMemory);
  const permission = useAtomValue(updateRoomMemory.permissionAtom(environmentId));
  const canSave = canSaveOverride ?? (onSave !== undefined || permission);
  const [content, setContent] = useState(room.memory.content);
  const [baselineVersion] = useState(room.memory.version);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stale = content !== room.memory.content && baselineVersion !== room.memory.version;
  const bytes = encoder.encode(content).byteLength;

  const save = async () => {
    if (!canSave || stale || saving) return;
    setSaving(true);
    setError(null);
    try {
      if (onSave !== undefined) {
        await onSave({ content, expectedVersion: room.memory.version });
      } else {
        const result = await saveMemory({
          environmentId,
          input: {
            roomId: room.id,
            content,
            expectedVersion: room.memory.version,
          },
        });
        if (result._tag !== "Success") throw result.cause;
      }
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{gt`Shared memory`}</DialogTitle>
          <DialogDescription>
            {gt`One Markdown document every member receives on its next turn.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>v{room.memory.version}</span>
            <span className="tabular-nums">
              {bytes} / {64 * 1024}
            </span>
          </div>
          <Textarea
            aria-label={gt`Shared memory`}
            value={content}
            size="sm"
            rows={12}
            onChange={(event) => setContent(event.currentTarget.value)}
          />
          {stale ? (
            <div role="alert" className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
              {gt`Shared memory changed. Copy your edits before reloading.`}{" "}
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setContent(room.memory.content);
                }}
              >
                {gt`Reload`}
              </Button>
            </div>
          ) : null}
          {error === null ? null : (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>
            {gt`Cancel`}
          </Button>
          <Button size="sm" disabled={!canSave || stale || saving} onClick={() => void save()}>
            {saving ? gt`Saving…` : gt`Save memory`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
