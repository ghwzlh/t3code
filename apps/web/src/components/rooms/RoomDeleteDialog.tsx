import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RoomId } from "@t3tools/contracts/rooms";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { formatEnvironmentQueryError } from "../../state/query";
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
  hasRemoteMembers,
  open,
  onOpenChange,
  onDeleted,
  onDelete,
  canDelete: canDeleteOverride,
}: {
  readonly environmentId: EnvironmentId;
  readonly roomId: RoomId;
  readonly hasRemoteMembers?: boolean | undefined;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDeleted?: (() => void) | undefined;
  readonly onDelete?: (() => void | Promise<void>) | undefined;
  readonly canDelete?: boolean | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const remove = useAtomCommand(deleteRoom);
  const permission = useAtomValue(deleteRoom.permissionAtom(environmentId));
  const canDelete = canDeleteOverride ?? (onDelete !== undefined || permission);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (!canDelete || deleting) return;
    setDeleting(true);
    setError(null);
    if (onDelete !== undefined) {
      try {
        await onDelete();
        onOpenChange(false);
        onDeleted?.();
      } catch (cause) {
        setError(thrownErrorMessage(cause, m) ?? String(cause));
      }
      setDeleting(false);
      return;
    }
    const result = await remove({ environmentId, input: { roomId } });
    if (result._tag === "Success") {
      onOpenChange(false);
      onDeleted?.();
    } else {
      setError(formatEnvironmentQueryError(result.cause, m));
    }
    setDeleting(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{gt`Delete room`}</DialogTitle>
          <DialogDescription>
            {hasRemoteMembers
              ? gt`This permanently deletes the room, its messages, and its local member threads. Remote member threads are disconnected and interrupted, not deleted. This cannot be undone.`
              : gt`This permanently deletes the room, its messages, and its member threads. This cannot be undone.`}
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
