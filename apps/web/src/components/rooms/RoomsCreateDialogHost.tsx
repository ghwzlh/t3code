import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";

import { useEnvironments } from "../../state/environments";
import { roomOverviewAtom } from "../../state/rooms";
import { CreateRoomDialog } from "./CreateRoomDialog";
import { setCreateRoomDialogOpen, useCreateRoomDialogOpen } from "./createRoomDialogBus";

/** Opens the create-room dialog for the command palette and other shell entry points. */
export function RoomsCreateDialogHost() {
  const overview = useAtomValue(roomOverviewAtom);
  const open = useCreateRoomDialogOpen();
  const { environments } = useEnvironments();
  const navigate = useNavigate();
  const environmentId = overview.entries[0]?.environmentId ?? environments[0]?.environmentId;
  if (!open || !overview.supported || environmentId === undefined) return null;
  return (
    <CreateRoomDialog
      environmentId={environmentId}
      open
      onOpenChange={(next) => {
        if (!next) setCreateRoomDialogOpen(false);
      }}
      onCreated={(room) => {
        setCreateRoomDialogOpen(false);
        void navigate({
          to: "/$environmentId/rooms/$roomId",
          params: { environmentId, roomId: room.id },
        });
      }}
    />
  );
}
