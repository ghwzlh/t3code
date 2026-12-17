import { create } from "zustand";

const useCreateRoomDialogStore = create<{ readonly open: boolean }>(() => ({ open: false }));

export function isCreateRoomDialogOpen(): boolean {
  return useCreateRoomDialogStore.getState().open;
}

export function useCreateRoomDialogOpen(): boolean {
  return useCreateRoomDialogStore((state) => state.open);
}

export function openCreateRoomDialog(): void {
  useCreateRoomDialogStore.setState({ open: true });
}

export function setCreateRoomDialogOpen(open: boolean): void {
  useCreateRoomDialogStore.setState({ open });
}
