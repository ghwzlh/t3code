import { useState } from "react";
import { useGT } from "gt-react";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useAssetUrlRefresh } from "../../assets/assetUrls";
import { useFilesystemReadAccess } from "../../state/filesystem";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useComposerDraftStore } from "../../composerDraftStore";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Switch } from "../ui/switch";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { readPetImageResponse } from "./petLibrary";

export function PetRequestDialog({
  open,
  onOpenChange,
  environmentId,
  projectId,
  onPrepare,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  onPrepare: (request: string) => void;
}) {
  const gt = useGT();
  const [request, setRequest] = useState("");
  const [newDraft, setNewDraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const createThread = useNewThreadHandler();
  const prepare = async () => {
    const text = request.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(false);
    try {
      if (newDraft && projectId) {
        const result = await createThread({ environmentId, projectId });
        if (!result) throw new Error("Could not open a draft");
        const store = useComposerDraftStore.getState();
        const existing = store.getComposerDraft(result.draftId)?.prompt ?? "";
        store.setPrompt(result.draftId, existing ? existing + "\n\n" + text : text);
      } else onPrepare(text);
      setRequest("");
      onOpenChange(false);
    } catch {
      setError(true);
    }
    setBusy(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Create a pet with your agent`}</DialogTitle>
          <DialogDescription>
            {gt`Describe the pet you want and ask your agent to save its image in this project. Your request will be added to a draft for you to review and send.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <label className="flex flex-col gap-2 text-sm">
            {gt`Pet image request`}
            <Textarea
              value={request}
              onChange={(event) => setRequest(event.currentTarget.value)}
              rows={5}
              maxLength={10_000}
              disabled={busy}
            />
          </label>
          <p className="text-xs text-muted-foreground">
            {gt`Use a transparent PNG or WebP up to 256 × 256, or an 8 × 11 sprite sheet (1536 × 2288). Choose a provider and model, attach reference images, and revise the result in the conversation. Image generation requires a capable agent or tool.`}
          </p>
          <label className="flex items-center justify-between gap-2 text-sm">
            {gt`Open a project draft`}
            <Switch
              checked={newDraft}
              disabled={!projectId || busy}
              onCheckedChange={setNewDraft}
            />
          </label>
          <p className="text-xs text-muted-foreground">{gt`When the image is ready, import its project file path from the pet menu. Existing draft text and attachments are kept.`}</p>
          {error ? (
            <p
              role="alert"
              className="text-sm text-destructive"
            >{gt`The request could not be prepared. Try again.`}</p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >{gt`Cancel`}</Button>
          <Button
            type="button"
            disabled={busy || !request.trim()}
            onClick={() => {
              void prepare();
            }}
          >{gt`Prepare draft`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function PetProjectImageImport({
  environmentId,
  threadId,
  workspaceCwd,
  onImport,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId | null;
  workspaceCwd: string | null;
  onImport: (file: File) => Promise<void>;
}) {
  const gt = useGT();
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { canReadFiles } = useFilesystemReadAccess(environmentId);
  const imagePath = path.trim();
  const isImage = /\.(png|webp|jpe?g)$/i.test(imagePath);
  const resource = !isImage
    ? null
    : threadId
      ? { _tag: "media-file" as const, threadId, path: imagePath, hostOnly: true as const }
      : workspaceCwd
        ? { _tag: "draft-workspace-file" as const, cwd: workspaceCwd, path: imagePath }
        : null;
  const prepareUrl = useAssetUrlRefresh(environmentId, resource);
  const importImage = async () => {
    if (!resource || !canReadFiles || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const url = await prepareUrl();
      if (!url) throw new Error("Image unavailable");
      const response = await fetch(url);
      const file = await readPetImageResponse(
        response,
        imagePath.split(/[\\/]/).at(-1) ?? "pet.png",
      );
      await onImport(file);
      setPath("");
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-2">
      <label className="flex flex-col gap-1 text-xs">
        {gt`Project image path`}
        <Input
          value={path}
          maxLength={1024}
          disabled={busy || !canReadFiles}
          onChange={(event) => setPath(event.currentTarget.value)}
        />
      </label>
      <Button
        size="sm"
        variant="outline"
        disabled={busy || !canReadFiles || !resource}
        onClick={() => {
          void importImage();
        }}
      >{gt`Import project image`}</Button>
      <p className="text-xs text-muted-foreground">{gt`Enter the image path from this conversation's workspace. Local and remote projects are supported. The pet is saved on this device.`}</p>
      {!canReadFiles ? (
        <p className="text-xs text-muted-foreground">{gt`Filesystem read permission is required.`}</p>
      ) : null}
      {failed ? (
        <p
          role="alert"
          className="text-xs text-destructive"
        >{gt`The image could not be imported. Check the path, image size, and available pet storage.`}</p>
      ) : null}
    </div>
  );
}
