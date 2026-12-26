import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { Room } from "@t3tools/contracts/rooms";
import { useState } from "react";
import {
  memorySections,
  memoryParts,
  memoryTitles,
  setMemoryPart,
} from "@t3tools/client-runtime/state/rooms";
import { useGT, useMessages } from "gt-react";

import { formatEnvironmentQueryError } from "../../state/query";
import { roomHistory, updateRoomMemory } from "../../state/rooms";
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
  const m = useMessages();
  const history = useAtomCommand(roomHistory);
  const [section, setSection] = useState("");
  const [revision, setRevision] = useState<Room["memory"]>();
  const displayed = revision ?? room.memory;
  const [baselineVersion, setBaseline] = useState(room.memory.version);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stale = baselineVersion !== room.memory.version;
  const bytes = encoder.encode(content).byteLength;

  const save = async () => {
    if (!canSave || stale || saving) return;
    setSaving(true);
    setError(null);
    if (onSave !== undefined) {
      try {
        await onSave({ content, expectedVersion: baselineVersion });
        onOpenChange(false);
      } catch (cause) {
        setError(thrownErrorMessage(cause, m) ?? String(cause));
      }
      setSaving(false);
      return;
    }
    const result = await saveMemory({
      environmentId,
      input: {
        roomId: room.id,
        content,
        expectedVersion: baselineVersion,
      },
    });
    if (result._tag === "Success") {
      onOpenChange(false);
    } else {
      setError(formatEnvironmentQueryError(result.cause, m));
    }
    setSaving(false);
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
            <span>
              v{displayed.version} ·{" "}
              {displayed.updatedBy
                ? room.members.find((item) => item.id === displayed.updatedBy)?.role.name
                : gt`You`}{" "}
              · {new Date(displayed.updatedAt).toLocaleString()}
            </span>
            <span className="tabular-nums">
              {bytes} / {64 * 1024}
            </span>
          </div>
          <div className="flex flex-wrap gap-1 py-2">
            {displayed.version > 1 && (
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  const result = await history({
                    environmentId,
                    input: { roomId: room.id, memoryVersion: displayed.version - 1 },
                  });
                  if (result._tag === "Success" && result.value.memoryRevision) {
                    setRevision(result.value.memoryRevision);
                    setError(null);
                  } else setError(gt`Version unavailable.`);
                }}
              >{gt`Previous version`}</Button>
            )}
            {revision && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setRevision(undefined)}
              >{gt`Current version`}</Button>
            )}
            <Button
              size="sm"
              variant={section ? "ghost" : "outline"}
              onClick={() => setSection("")}
            >{gt`Full document`}</Button>
            {memorySections.map((key, i) => (
              <Button
                key={key}
                size="sm"
                variant={section === key ? "outline" : "ghost"}
                onClick={() => setSection(key)}
              >
                {m(memoryTitles[i]!)}
              </Button>
            ))}
          </div>
          <Textarea
            aria-label={gt`Shared memory`}
            readOnly={!!revision || !canSave}
            value={
              section
                ? (memoryParts(revision?.content ?? content).parts.get(section) ?? "")
                : (revision?.content ?? content)
            }
            size="sm"
            rows={12}
            onChange={(event) =>
              setContent(
                section
                  ? setMemoryPart(content, section, event.currentTarget.value)
                  : event.currentTarget.value,
              )
            }
          />
          {stale ? (
            <div role="alert" className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
              {gt`Shared memory changed. Copy your edits before reloading.`}{" "}
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setContent(room.memory.content);
                  setBaseline(room.memory.version);
                  setRevision(undefined);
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
          <Button
            size="sm"
            disabled={!canSave || stale || saving || !!revision}
            onClick={() => void save()}
          >
            {saving ? gt`Saving…` : gt`Save memory`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
