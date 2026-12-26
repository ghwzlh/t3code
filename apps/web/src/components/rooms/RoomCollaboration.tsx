import type { Room } from "@t3tools/contracts/rooms";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  roomDeliveryLabel,
  memberRun,
  roomMessagePreview,
  memoryParts,
  memorySections,
  memoryTitles,
} from "@t3tools/client-runtime/state/rooms";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "../ui/button";

export function RoomCollaboration({
  room,
  environmentId,
  onClose,
  onMemory,
}: {
  room: Room;
  environmentId: EnvironmentId;
  onClose: () => void;
  onMemory: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [tab, setTab] = useState(0);
  const memory = memoryParts(room.memory.content);
  return (
    <aside className="absolute inset-y-0 right-0 z-20 flex w-[min(100%,23rem)] flex-col gap-3 border-l border-border bg-background p-4 text-sm shadow-lg lg:static lg:shadow-none">
      <div className="flex items-center justify-between">
        <strong>{gt`Collaboration`}</strong>
        <Button size="sm" variant="ghost" onClick={onClose}>{gt`Close`}</Button>
      </div>
      <nav className="flex flex-wrap gap-1">
        {[gt`Tasks`, gt`Members`, gt`Shared memory`, gt`Activity`].map((name, i) => (
          <Button
            size="sm"
            variant={tab === i ? "outline" : "ghost"}
            key={name}
            aria-pressed={tab === i}
            onClick={() => setTab(i)}
          >
            {name}
          </Button>
        ))}
      </nav>
      <div className="min-h-0 space-y-3 overflow-y-auto wrap-anywhere">
        {tab === 0 && (
          <>
            <p className="text-muted-foreground">{room.objective}</p>
            {room.receipts?.toReversed().map((item) => {
              const run = room.runs?.find((run) => run.id === item.deliveryId);
              const result =
                run?.runId &&
                room.messages.find(
                  (message) =>
                    message.sourceRunId === run.runId && message.sender.memberId === run.memberId,
                );
              return (
                <div
                  key={item.messageId + item.ordinal}
                  className="rounded-xl border border-border p-3"
                >
                  <div className="text-xs text-muted-foreground">
                    @{item.handle} · {roomDeliveryLabel(item.status, m)}
                  </div>
                  <p>{item.task}</p>
                  {result && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {roomMessagePreview(result)}
                    </p>
                  )}
                </div>
              );
            })}
            {!room.receipts?.length && <p>{gt`No assignments yet.`}</p>}
          </>
        )}
        {tab === 1 &&
          room.members.map((member) => (
            <Link
              className="block rounded-xl border border-border p-3 hover:bg-muted"
              key={member.id}
              to="/$environmentId/$threadId"
              params={{
                environmentId: member.environmentId ?? environmentId,
                threadId: member.threadId,
              }}
            >
              <strong>{member.role.name}</strong> ·{" "}
              {roomDeliveryLabel(memberRun(room, member.id)?.status, m)}
              <p className="text-xs text-muted-foreground">
                {member.role.modelSelection.model} ·{" "}
                {member.environmentId ?? room.worktreePath ?? room.projectId}
              </p>
            </Link>
          ))}
        {tab === 2 && (
          <>
            <Button size="sm" variant="outline" onClick={onMemory}>
              {gt`Edit memory`} · v{room.memory.version}
            </Button>
            <p className="whitespace-pre-wrap">{memory.intro}</p>
            {memorySections.map((name, i) => (
              <section key={name}>
                <strong>{m(memoryTitles[i]!)}</strong>
                <p className="whitespace-pre-wrap text-muted-foreground">
                  {memory.parts.get(name) || (i === 0 ? room.objective : gt`Empty`)}
                </p>
              </section>
            ))}
          </>
        )}
        {tab === 3 &&
          room.runs
            ?.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .map((run) => (
              <div key={run.id} className="border-b border-border pb-2">
                <div>
                  #{run.throughSequence} · @
                  {room.members.find((member) => member.id === run.memberId)?.role.handle} ·{" "}
                  {roomDeliveryLabel(run.status, m)}
                </div>
                <p className="text-xs text-muted-foreground">
                  {new Date(run.updatedAt).toLocaleString()} · {gt`Tool calls`} {run.tools} ·{" "}
                  {gt`Failed calls`} {run.failures}
                </p>
              </div>
            ))}
      </div>
    </aside>
  );
}
