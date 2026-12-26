import {
  SWARM_COORDINATOR_NAME,
  SWARM_DEFAULT_CHANNEL,
  type Swarm,
  type SwarmMember,
  type SwarmMessage,
} from "@t3tools/contracts/swarm";

export const HIVE_HEX_RADIUS = 94;
const HIVE_HEX_GAP = 12;
const HIVE_PADDING = 36;
const SQRT3 = Math.sqrt(3);

export type HiveCellHighlight = "completed" | "just_posted" | "idle";
export type HiveBeeStatus = "done" | "working" | "waiting" | "killed";

export interface HiveCellBee {
  readonly member: SwarmMember;
  readonly status: HiveBeeStatus;
}

export interface HiveCell {
  readonly id: string;
  readonly kind: "coordinator" | "workstream";
  readonly title: string;
  readonly cx: number;
  readonly cy: number;
  readonly doneCount: number;
  readonly totalCount: number;
  readonly highlight: HiveCellHighlight;
  readonly bees: ReadonlyArray<HiveCellBee>;
}

export interface HiveWaitingArrow {
  readonly id: string;
  readonly fromCellId: string;
  readonly toCellId: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly label: string;
}

export interface HiveScene {
  readonly cells: ReadonlyArray<HiveCell>;
  readonly waitingArrows: ReadonlyArray<HiveWaitingArrow>;
  readonly width: number;
  readonly height: number;
  readonly completedTotal: number;
  readonly taskTotal: number;
}

// Ring 1 starts with Top, Bottom-Right, Bottom-Left so 3 cells form the
// symmetric triangular honeycomb around the central Coordinator hex.
const AXIAL_SLOTS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, 0],
  [-1, 1],
  [1, -1],
  [0, 1],
  [-1, 0],
  [0, -2],
  [2, -1],
  [2, 0],
  [1, 1],
  [0, 2],
  [-1, 2],
  [-2, 2],
  [-2, 1],
  [-2, 0],
  [-1, -1],
  [1, -2],
  [2, -2],
];

export function flatTopHexPoints(cx: number, cy: number, radius: number): string {
  const points: string[] = [];
  for (let idx = 0; idx < 6; idx += 1) {
    const angle = (Math.PI / 3) * idx;
    const x = cx + radius * Math.cos(angle);
    const y = cy + radius * Math.sin(angle);
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return points.join(" ");
}

export function formatReplaySpan(messages: ReadonlyArray<Pick<SwarmMessage, "createdAt">>): string {
  if (messages.length < 2) return "0s";
  const first = Date.parse(messages[0]!.createdAt);
  const last = Date.parse(messages[messages.length - 1]!.createdAt);
  if (Number.isNaN(first) || Number.isNaN(last) || last <= first) return "0s";

  const totalSeconds = Math.max(0, Math.round((last - first) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function wrapHexTitle(title: string, maxCharsPerLine = 17): ReadonlyArray<string> {
  const words = title.trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return [""];

  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
      continue;
    }
    if (current.length > 0) {
      lines.push(current);
      if (lines.length === 2) {
        const prev = lines[1]!;
        lines[1] =
          prev.length > maxCharsPerLine - 1 ? `${prev.slice(0, maxCharsPerLine - 2)}…` : `${prev}…`;
        return lines;
      }
      current = word;
    } else {
      lines.push(`${word.slice(0, maxCharsPerLine - 1)}…`);
      if (lines.length === 2) return lines;
      current = "";
    }
  }
  if (current.length > 0) {
    if (lines.length === 1 && current.length > maxCharsPerLine) {
      lines.push(`${current.slice(0, maxCharsPerLine - 1)}…`);
    } else {
      lines.push(current);
    }
  }
  return lines.slice(0, 2);
}

function formatFallbackTitle(name: string): string {
  return name
    .split(/[-_]/u)
    .filter(Boolean)
    .map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`)
    .join(" ");
}

function axialToPixel(q: number, r: number): { readonly x: number; readonly y: number } {
  const stepRadius = HIVE_HEX_RADIUS + HIVE_HEX_GAP / SQRT3;
  return {
    x: stepRadius * 1.5 * q,
    y: stepRadius * SQRT3 * (r + q / 2),
  };
}

function resolveMessageTargetNames(
  message: SwarmMessage,
  swarm: Pick<Swarm, "members" | "channels">,
): ReadonlySet<string> {
  const memberByName = new Map(swarm.members.map((m) => [m.name, m]));
  const targets = new Set<string>();

  for (const mention of message.mentions) {
    if (mention === "all") continue;
    if (mention.startsWith("#")) {
      const channelName = mention.slice(1);
      if (channelName === SWARM_DEFAULT_CHANNEL) continue;
      const channel = swarm.channels.find((c) => c.name === channelName && !c.archived);
      if (!channel) continue;
      for (const subscriber of channel.subscribers) {
        if (subscriber !== message.sender && memberByName.has(subscriber)) {
          targets.add(subscriber);
        }
      }
      continue;
    }
    if (memberByName.has(mention) && mention !== message.sender) {
      targets.add(mention);
      continue;
    }
    for (const member of swarm.members) {
      if (member.groupName === mention && member.name !== message.sender) {
        targets.add(member.name);
      }
    }
  }

  return targets;
}

export function deriveHiveScene(
  swarm: Swarm,
  replayedMessages: ReadonlyArray<SwarmMessage>,
  isLive: boolean,
): HiveScene {
  const memberByName = new Map(swarm.members.map((member) => [member.name, member]));
  const doneSenders = new Set<string>();
  for (const message of replayedMessages) {
    if (message.tags.includes("done")) {
      doneSenders.add(message.sender);
    }
  }

  const lastMessage =
    replayedMessages.length > 0 ? replayedMessages[replayedMessages.length - 1]! : null;
  const coordinator =
    swarm.members.find(
      (member) => member.name === SWARM_COORDINATOR_NAME || member.role === "coordinator",
    ) ?? null;

  interface DraftWorkstream {
    readonly id: string;
    readonly title: string;
    readonly members: ReadonlyArray<SwarmMember>;
    readonly doneCount: number;
    readonly totalCount: number;
  }

  const workstreams: DraftWorkstream[] = [];
  const assignedMembers = new Set<string>();
  if (coordinator) assignedMembers.add(coordinator.name);

  const planThreads = swarm.plan?.threads ?? [];
  const planTasks = swarm.plan?.tasks ?? [];

  for (const thread of planThreads) {
    const members = thread.members
      .map((name) => memberByName.get(name))
      .filter(
        (member): member is SwarmMember => member !== undefined && member.role !== "coordinator",
      );
    for (const member of members) {
      assignedMembers.add(member.name);
    }
    const groupTasks = planTasks.filter((task) => task.threadGroup === thread.id);

    let doneCount = 0;
    let totalCount = 1;
    if (groupTasks.length > 0) {
      totalCount = groupTasks.length;
      if (isLive) {
        doneCount = groupTasks.filter((task) => task.status === "done").length;
      } else {
        doneCount = groupTasks.filter(
          (task) => task.owner !== undefined && doneSenders.has(task.owner),
        ).length;
      }
    } else if (members.length > 0) {
      totalCount = members.length;
      if (isLive && thread.status === "done") {
        doneCount = members.length;
      } else {
        doneCount = members.filter((member) => doneSenders.has(member.name)).length;
      }
    } else {
      totalCount = 1;
      doneCount = isLive && thread.status === "done" ? 1 : 0;
    }

    workstreams.push({
      id: `thread:${thread.id}`,
      title: thread.title,
      members,
      doneCount,
      totalCount,
    });
  }

  // Group remaining non-coordinator, non-monitor workers so every worker gets a honeycomb cell.
  const unassignedWorkers = swarm.members.filter(
    (member) =>
      !assignedMembers.has(member.name) &&
      member.role !== "coordinator" &&
      member.role !== "monitor",
  );
  const groupedFallback = new Map<string, SwarmMember[]>();
  for (const worker of unassignedWorkers) {
    const key = worker.groupName ?? worker.name;
    const list = groupedFallback.get(key) ?? [];
    list.push(worker);
    groupedFallback.set(key, list);
  }

  for (const [key, members] of groupedFallback.entries()) {
    const doneCount = members.filter((member) => doneSenders.has(member.name)).length;
    workstreams.push({
      id: `worker:${key}`,
      title: formatFallbackTitle(key),
      members,
      doneCount,
      totalCount: Math.max(1, members.length),
    });
  }

  const rawCells: Array<
    Omit<HiveCell, "cx" | "cy"> & { readonly rawX: number; readonly rawY: number }
  > = [];

  let completedTotal = 0;
  let taskTotal = 0;
  const memberToCellId = new Map<string, string>();

  for (let idx = 0; idx < workstreams.length; idx += 1) {
    const ws = workstreams[idx]!;
    completedTotal += ws.doneCount;
    taskTotal += ws.totalCount;

    const slot = AXIAL_SLOTS[idx] ?? [idx - AXIAL_SLOTS.length + 2, -2];
    const { x, y } = axialToPixel(slot[0], slot[1]);
    const memberNames = new Set(ws.members.map((m) => m.name));
    for (const name of memberNames) {
      memberToCellId.set(name, ws.id);
    }

    const isJustPosted = lastMessage !== null && memberNames.has(lastMessage.sender);
    const isCompleted = ws.totalCount > 0 && ws.doneCount >= ws.totalCount;
    const highlight: HiveCellHighlight = isJustPosted
      ? "just_posted"
      : isCompleted
        ? "completed"
        : "idle";

    const bees: HiveCellBee[] = ws.members.map((member) => {
      if (member.state === "killed") return { member, status: "killed" };
      if (doneSenders.has(member.name) || (isLive && isCompleted)) {
        return { member, status: "done" };
      }
      if (
        (isLive && member.state === "working") ||
        (!isLive && lastMessage?.sender === member.name)
      ) {
        return { member, status: "working" };
      }
      return { member, status: "waiting" };
    });

    rawCells.push({
      id: ws.id,
      kind: "workstream",
      title: ws.title,
      rawX: x,
      rawY: y,
      doneCount: ws.doneCount,
      totalCount: ws.totalCount,
      highlight,
      bees,
    });
  }

  const coordinatorId = "cell:coordinator";
  if (coordinator) {
    memberToCellId.set(coordinator.name, coordinatorId);
  }
  const coordinatorHighlight: HiveCellHighlight =
    lastMessage !== null && lastMessage.sender === SWARM_COORDINATOR_NAME
      ? "just_posted"
      : taskTotal > 0 && completedTotal >= taskTotal
        ? "completed"
        : "idle";

  rawCells.unshift({
    id: coordinatorId,
    kind: "coordinator",
    title: SWARM_COORDINATOR_NAME,
    rawX: 0,
    rawY: 0,
    doneCount: completedTotal,
    totalCount: taskTotal,
    highlight: coordinatorHighlight,
    bees: coordinator
      ? [
          {
            member: coordinator,
            status:
              coordinatorHighlight === "completed"
                ? "done"
                : isLive && coordinator.state === "working"
                  ? "working"
                  : "waiting",
          },
        ]
      : [],
  });

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const cell of rawCells) {
    const halfW = HIVE_HEX_RADIUS;
    const halfH = (HIVE_HEX_RADIUS * SQRT3) / 2;
    if (cell.rawX - halfW < minX) minX = cell.rawX - halfW;
    if (cell.rawX + halfW > maxX) maxX = cell.rawX + halfW;
    if (cell.rawY - halfH < minY) minY = cell.rawY - halfH;
    if (cell.rawY + halfH > maxY) maxY = cell.rawY + halfH;
  }

  const contentWidth = Math.max(240, maxX - minX);
  const contentHeight = Math.max(220, maxY - minY);
  const width = Math.max(460, Math.ceil(contentWidth + HIVE_PADDING * 2));
  const height = Math.max(360, Math.ceil(contentHeight + HIVE_PADDING * 2));
  const offsetX = (width - contentWidth) / 2 - minX;
  const offsetY = (height - contentHeight) / 2 - minY;

  const cells: HiveCell[] = rawCells.map(({ rawX, rawY, ...rest }) => ({
    ...rest,
    cx: rawX + offsetX,
    cy: rawY + offsetY,
  }));
  const cellById = new Map(cells.map((cell) => [cell.id, cell]));

  const waitingArrows: HiveWaitingArrow[] = [];
  if (lastMessage !== null) {
    const fromCellId = memberToCellId.get(lastMessage.sender);
    const fromCell = fromCellId ? cellById.get(fromCellId) : undefined;
    if (fromCell) {
      const targetNames = resolveMessageTargetNames(lastMessage, swarm);
      const emittedTargets = new Set<string>();
      for (const targetName of targetNames) {
        const toCellId = memberToCellId.get(targetName);
        if (!toCellId || toCellId === fromCell.id || emittedTargets.has(toCellId)) continue;
        const toCell = cellById.get(toCellId);
        if (!toCell) continue;
        emittedTargets.add(toCellId);

        const dx = toCell.cx - fromCell.cx;
        const dy = toCell.cy - fromCell.cy;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const trim = HIVE_HEX_RADIUS * 0.62;
        if (dist <= trim * 2) continue;
        const ux = dx / dist;
        const uy = dy / dist;

        waitingArrows.push({
          id: `wait:${fromCell.id}->${toCell.id}`,
          fromCellId: fromCell.id,
          toCellId: toCell.id,
          x1: fromCell.cx + ux * trim,
          y1: fromCell.cy + uy * trim,
          x2: toCell.cx - ux * trim,
          y2: toCell.cy - uy * trim,
          label: `@${lastMessage.sender} -> @${targetName}`,
        });
      }
    }
  }

  return {
    cells,
    waitingArrows,
    width,
    height,
    completedTotal,
    taskTotal,
  };
}
