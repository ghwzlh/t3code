import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, RoomId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { deleteRoom } from "../../state/rooms";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

export function RoomDeleteDialog({
  environmentId,
  roomId,
  open,
  onOpenChange,
  onDeleted,
  onDelete,
  canDelete: canDeleteOverride,
}: {
  readonly environmentId: EnvironmentId;
  readonly roomId: RoomId;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDeleted?: (() => void) | undefined;
  readonly onDelete?: (() => void | Promise<void>) | undefined;
  readonly canDelete?: boolean | undefined;
}) {
  const gt = useGT();
  const remove = useAtomCommand(deleteRoom);
  const permission = useAtomValue(deleteRoom.permissionAtom(environmentId));
  const canDelete = canDeleteOverride ?? (onDelete !== undefined || permission);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (!canDelete || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      if (onDelete !== undefined) {
        await onDelete();
      } else {
        const result = await remove({ environmentId, input: { roomId } });
        if (result._tag !== "Success") throw result.cause;
      }
      onOpenChange(false);
      onDeleted?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{gt`Delete room`}</DialogTitle>
          <DialogDescription>
            {gt`This permanently deletes the room, its messages, and its member threads. This cannot be undone.`}
          </DialogDescription>
        </DialogHeader>
        {error === null ? null : (
          <div role="alert" className="px-4 text-sm text-destructive">
            {error}
          </div>
        )}
        <DialogFooter>
          <Button
            size="sm"
            variant="outline"
            disabled={deleting}
            onClick={() => onOpenChange(false)}
          >
            {gt`Cancel`}
          </Button>
          <Button
            size="sm"
            variant="destructive"
            disabled={!canDelete || deleting}
            onClick={() => void confirm()}
          >
            {deleting ? gt`Deleting…` : gt`Delete room`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
