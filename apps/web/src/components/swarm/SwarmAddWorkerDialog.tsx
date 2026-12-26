import { useAtomValue } from "@effect/atom-react";
import { T, useGT, Var } from "gt-react";
import {
  isValidSwarmWorkerName,
  type Swarm,
  type SwarmModelOption,
  type SwarmNewWorkerWorkspace,
} from "@t3tools/contracts/swarm";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { useState } from "react";

import { addSwarmMember, swarmModelsAtom } from "../../state/swarm";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";

const INHERIT_MODEL_VALUE = "__inherit__";
const NO_FORK_VALUE = "__none__";

export function SwarmAddWorkerDialog(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly swarm: Swarm;
}) {
  const { open, onOpenChange, environmentId, swarm } = props;
  const gt = useGT();
  const modelsResult = useAtomValue(swarmModelsAtom(environmentId, true));
  const runAddMember = useAtomCommand(addSwarmMember);

  const [name, setName] = useState("");
  const [brief, setBrief] = useState("");
  const [selectedModelKey, setSelectedModelKey] = useState(INHERIT_MODEL_VALUE);
  const [workspace, setWorkspace] = useState<SwarmNewWorkerWorkspace>("inherit");
  const [forkSource, setForkSource] = useState(NO_FORK_VALUE);
  const [countText, setCountText] = useState("1");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const modelOptions: ReadonlyArray<SwarmModelOption> =
    modelsResult._tag === "Success" ? modelsResult.value.models : [];

  const normalizedName = name.trim().toLowerCase();
  const nameValid = normalizedName.length > 0 && isValidSwarmWorkerName(normalizedName);
  const count = Number.parseInt(countText, 10);
  const countValid = Number.isInteger(count) && count >= 1 && count <= 12;
  const canSubmit = nameValid && brief.trim().length > 0 && countValid && !submitting;

  const resetForm = () => {
    setName("");
    setBrief("");
    setSelectedModelKey(INHERIT_MODEL_VALUE);
    setWorkspace("inherit");
    setForkSource(NO_FORK_VALUE);
    setCountText("1");
    setErrorMessage(null);
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setErrorMessage(null);

    let modelSelection: ModelSelection | undefined;
    if (selectedModelKey !== INHERIT_MODEL_VALUE) {
      const option = modelOptions.find(
        (item) => `${item.instanceId}::${item.model}` === selectedModelKey,
      );
      if (option) {
        modelSelection = {
          instanceId: option.instanceId,
          model: option.model,
        };
      }
    }

    const result = await runAddMember({
      environmentId,
      input: {
        swarmId: swarm.id,
        name: normalizedName,
        brief: brief.trim(),
        ...(modelSelection ? { modelSelection } : {}),
        ...(forkSource !== NO_FORK_VALUE ? { fork: forkSource } : { workspace }),
        ...(count > 1 ? { n: count } : {}),
      },
    });
    setSubmitting(false);
    if (result._tag !== "Success") {
      setErrorMessage(gt`Failed to spawn worker.`);
      return;
    }
    resetForm();
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setErrorMessage(null);
        onOpenChange(nextOpen);
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Add Swarm Worker</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Spawn a worker agent with a focused brief. Its assignment is posted publicly on the
              swarm board.
            </T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2 space-y-1.5">
                <Label htmlFor="swarm-worker-name">
                  <T>Worker Name</T>
                </Label>
                <Input
                  id="swarm-worker-name"
                  placeholder={gt`e.g. backend, verifier, ui-polish`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
                {name.trim().length > 0 && !nameValid ? (
                  <p className="text-xs text-destructive">
                    <T>Lowercase letters, digits, - or _ (max 24 chars; not all/coordinator).</T>
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="swarm-worker-count">
                  <T>Count (1-12)</T>
                </Label>
                <Input
                  id="swarm-worker-count"
                  type="number"
                  min={1}
                  max={12}
                  value={countText}
                  onChange={(event) => setCountText(event.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="swarm-worker-brief">
                <T>Assignment Brief</T>
              </Label>
              <Textarea
                id="swarm-worker-brief"
                rows={4}
                placeholder={gt`Describe what this worker owns, files it should touch, and what done looks like...`}
                value={brief}
                onChange={(event) => setBrief(event.target.value)}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>
                  <T>Model</T>
                </Label>
                <Select
                  value={selectedModelKey}
                  onValueChange={(value) => {
                    if (value !== null) setSelectedModelKey(value);
                  }}
                >
                  <SelectTrigger size="sm">
                    <SelectValue placeholder={gt`Inherit coordinator model`} />
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={INHERIT_MODEL_VALUE}>
                      <T>Inherit coordinator model</T>
                    </SelectItem>
                    {modelOptions.map((option) => {
                      const key = `${option.instanceId}::${option.model}`;
                      return (
                        <SelectItem key={key} value={key}>
                          {option.displayName} ({option.provider})
                        </SelectItem>
                      );
                    })}
                  </SelectPopup>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>
                  <T>Workspace</T>
                </Label>
                <Select
                  value={forkSource === NO_FORK_VALUE ? workspace : "inherit"}
                  disabled={forkSource !== NO_FORK_VALUE}
                  onValueChange={(value) => {
                    if (value === "inherit" || value === "branch") {
                      setWorkspace(value);
                    }
                  }}
                >
                  <SelectTrigger size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="inherit">
                      <T>Shared workspace</T>
                    </SelectItem>
                    <SelectItem value="branch">
                      <T>Own worktree (parallel edits)</T>
                    </SelectItem>
                  </SelectPopup>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>
                <T>Fork Conversation From (optional)</T>
              </Label>
              <Select
                value={forkSource}
                onValueChange={(value) => {
                  if (value !== null) setForkSource(value);
                }}
              >
                <SelectTrigger size="sm">
                  <SelectValue placeholder={gt`Start fresh`} />
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={NO_FORK_VALUE}>
                    <T>Start fresh (empty history)</T>
                  </SelectItem>
                  {swarm.members
                    .filter((member) => member.state !== "killed")
                    .map((member) => (
                      <SelectItem key={member.name} value={member.name}>
                        @{member.name} ({member.role})
                      </SelectItem>
                    ))}
                </SelectPopup>
              </Select>
            </div>

            {errorMessage ? <p className="text-xs text-destructive">{errorMessage}</p> : null}
          </div>
        </DialogPanel>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" size="sm" />}>
            <T>Cancel</T>
          </DialogClose>
          <Button size="sm" disabled={!canSubmit} onClick={() => void handleSubmit()}>
            {submitting ? (
              <T>Spawning...</T>
            ) : count > 1 ? (
              <T>
                Spawn <Var>{count}</Var> Workers
              </T>
            ) : (
              <T>Spawn Worker</T>
            )}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
