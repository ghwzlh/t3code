import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { type ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type Room } from "@t3tools/contracts/rooms";
import { type ProjectScript } from "@t3tools/contracts/project";
import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import { resolveProjectScripts, projectScriptTerminalInput } from "@t3tools/shared/projectScripts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { FolderGit2Icon } from "lucide-react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useState } from "react";
import { useDiffPanelStore } from "../../diffPanelStore";
import { useRightPanelStore } from "../../rightPanelStore";
import { useTerminalUiStateStore } from "../../terminalUiStateStore";
import { useProject, useThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { useEnvironmentQuery } from "../../state/query";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { vcsEnvironment } from "../../state/vcs";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useT3ProjectFileState } from "../../hooks/useT3ProjectFileScripts";
import { useLogicalProjectEnvironments } from "../../hooks/useLogicalProjectEnvironments";
import { useThreadTerminalActions } from "../terminal/useThreadTerminalActions";
import { useProjectScriptEditing } from "../chat/useProjectScriptEditing";
import { shortcutLabelForCommand } from "../../keybindings";
import { OpenInPicker } from "../chat/OpenInPicker";
import { BranchToolbar } from "../BranchToolbar";
import GitActionsControl from "../GitActionsControl";
import ProjectScriptsControl from "../ProjectScriptsControl";
import { toastManager } from "../ui/toast";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

export function RoomProjectPanel({
  room,
  environmentId,
  inline = false,
}: {
  inline?: boolean;
  room: Room;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const wide = useMediaQuery("xl");
  const local = room.members.find((member) => !member.environmentId && member.status !== "removed");
  const member = local ?? room.members.find((member) => member.status !== "removed");
  if (!member || wide !== inline) return null;
  if (inline)
    return (
      <aside
        className="my-3 mr-3 max-h-full w-70 shrink-0 self-start overflow-y-auto rounded-2xl border border-border bg-card p-3"
        data-room-project=""
      >
        <ProjectControls
          environmentId={member.environmentId ?? environmentId}
          threadId={member.threadId}
        />
      </aside>
    );
  return (
    <div className="flex justify-end" data-room-project="">
      <Popover>
        <PopoverTrigger render={<Button type="button" size="xs" variant="ghost-muted" />}>
          <FolderGit2Icon className="size-3.5" />
          {gt`Project`}
        </PopoverTrigger>
        <PopoverPopup align="end" side="top" padding="compact" width="sm">
          <ProjectControls
            environmentId={member.environmentId ?? environmentId}
            threadId={member.threadId}
          />
        </PopoverPopup>
      </Popover>
    </div>
  );
}

function ProjectControls({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const ref = scopeThreadRef(environmentId, threadId);
  const thread = useThreadShell(ref);
  const project = useProject(thread ? scopeProjectRef(environmentId, thread.projectId) : null);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const settings = useEnvironmentSettings(environmentId);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const environments = useLogicalProjectEnvironments(project, false);
  const cwd = thread?.worktreePath ?? project?.workspaceRoot ?? null;
  const offersGit = project && config && !isScratchProject(project, config.scratchWorkspaceRoot);
  const status = useEnvironmentQuery(
    offersGit && cwd ? vcsEnvironment.status({ environmentId, input: { cwd } }) : null,
  );
  const scripts = useProjectScriptEditing({ environmentId, project, settings });
  const file = useT3ProjectFileState(environmentId, cwd);
  const terminal = useThreadTerminalActions(ref);
  const allowed = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const [origin, setOrigin] = useState(false);
  if (!project || !thread || !cwd || !config)
    return <p className="py-2 text-xs text-muted-foreground">{gt`Project unavailable`}</p>;
  const open = () =>
    navigate({ to: "/$environmentId/$threadId", params: { environmentId, threadId } });
  const run = async (script: ProjectScript) => {
    const launched = terminal.launchTerminal({
      place: (id) => useTerminalUiStateStore.getState().newTerminal(ref, id),
      stopOnSettle: script.stopOnSettle ?? false,
      size: { cols: 120, rows: 30 },
    });
    if (!launched || (await launched.result)._tag !== "Success") return;
    const result = await terminal.writeToTerminal(
      launched.terminalId,
      projectScriptTerminalInput(script.command),
      () => {
        toastManager.add({
          type: "error",
          title: gt`Failed to run script "${{ name: script.name }}".`,
        });
      },
    );
    if (result?._tag !== "Success") return;
    await open();
  };
  const branch = {
    environmentId,
    threadId,
    projectId: project.id,
    worktreePath: thread.worktreePath,
    isServerThread: true,
    showGitControls: status.data?.isRepo === true,
    envMode: thread.worktreePath ? ("worktree" as const) : ("local" as const),
    envLocked: true,
    onEnvModeChange: () => {},
    startFromOrigin: origin,
    onStartFromOriginChange: setOrigin,
  };
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-thread-details-card="" data-density="full">
      <BranchToolbar
        layout="panel"
        panelSection="workspace"
        availableEnvironments={environments}
        {...branch}
      />
      <OpenInPicker
        environmentId={environmentId}
        openFavoriteEditorShortcutLabel={shortcutLabelForCommand(
          keybindings,
          "editor.openFavorite",
        )}
        availableEditors={config.availableEditors}
        openInCwd={cwd}
        enableShortcut={false}
        displayMode="panel"
      />
      <ProjectScriptsControl
        environmentId={environmentId}
        displayMode="panel"
        scripts={resolveProjectScripts(settings, project)}
        fileScripts={file.scripts}
        onActionsMenuOpen={file.refresh}
        preferredScriptId={null}
        onRunScript={allowed ? run : undefined}
        onAddScript={scripts.saveProjectScript}
        onUpdateScript={scripts.updateProjectScript}
        onDeleteScript={scripts.deleteProjectScript}
      />
      {status.data?.isRepo ? (
        <div className="mt-2 flex flex-col gap-0.5 border-t border-border pt-2">
          <BranchToolbar layout="panel" panelSection="branch" {...branch} />
          <GitActionsControl
            gitCwd={cwd}
            name={project.title}
            workspaceMutationId={null}
            activeThreadRef={ref}
            onOpenChanges={() => {
              useDiffPanelStore.getState().selectDefaultScope(ref);
              useRightPanelStore.getState().open(ref, "diff");
              void open();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
