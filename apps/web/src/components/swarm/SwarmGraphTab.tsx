import {
  deriveSwarmGraph,
  SWARM_COORDINATOR_NAME,
  type Swarm,
  type SwarmGraphEdge,
  type SwarmGraphNode,
} from "@t3tools/contracts/swarm";
import { type ThreadId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, Var } from "gt-react";
import {
  AtSignIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  FilterIcon,
  HashIcon,
  Maximize2Icon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  SkipBackIcon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from "react";

import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { QueenBeeSprite, WorkerBeeSprite } from "./SwarmBeeSprites";
import {
  deriveHiveScene,
  flatTopHexPoints,
  formatReplaySpan,
  HIVE_HEX_RADIUS,
  wrapHexTitle,
  type HiveBeeStatus,
  type HiveCell,
  type HiveCellHighlight,
} from "./swarmHiveLayout";
import {
  memberColor,
  memberInitials,
  memberStateBadgeVariant,
  memberStateDotClass,
  memberStateSvgFillClass,
} from "./swarmVisuals";

const NODE_WIDTH = 208;
const NODE_HEIGHT = 74;
const NODE_RADIUS = 16;
const HORIZONTAL_GAP = 40;
const VERTICAL_GAP = 128;
const GRAPH_PADDING = 56;
const ALL_CHANNELS_VALUE = "__all__";
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 1.8;

type GraphViewMode = "hive" | "mentions";
type ReplayPacing = "even" | "realtime";
type ReplaySpeed = "0.5" | "1" | "2" | "4";

interface PositionedNode {
  readonly node: SwarmGraphNode;
  readonly x: number;
  readonly y: number;
}

interface PlacedMentionEdge {
  readonly edge: SwarmGraphEdge;
  readonly path: string;
  readonly labelX: number;
  readonly labelY: number;
  readonly pillWidth: number;
  readonly pillHeight: number;
}

interface RectBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function boxesOverlap(a: RectBox, b: RectBox, pad = 6): boolean {
  return (
    a.x - pad < b.x + b.width &&
    a.x + a.width + pad > b.x &&
    a.y - pad < b.y + b.height &&
    a.y + a.height + pad > b.y
  );
}

function truncateNodeName(name: string, max = 13): string {
  return name.length > max ? `${name.slice(0, max - 1)}…` : name;
}

/**
 * Top-down hierarchical tree layout: clusters children beneath their `addedBy`
 * spawner and centers each parent over the horizontal span of its subtree.
 */
function layoutGraphNodes(nodes: ReadonlyArray<SwarmGraphNode>): {
  readonly positioned: ReadonlyArray<PositionedNode>;
  readonly width: number;
  readonly height: number;
} {
  if (nodes.length === 0) {
    return { positioned: [], width: 520, height: 320 };
  }

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const childrenByParent = new Map<string, SwarmGraphNode[]>();
  const roots: SwarmGraphNode[] = [];

  for (const node of nodes) {
    if (node.addedBy !== null && node.addedBy !== node.id && nodeById.has(node.addedBy)) {
      const list = childrenByParent.get(node.addedBy) ?? [];
      list.push(node);
      childrenByParent.set(node.addedBy, list);
    } else {
      roots.push(node);
    }
  }

  const sortNodes = (list: SwarmGraphNode[]) => {
    list.sort((a, b) => {
      if (a.role === "coordinator" && b.role !== "coordinator") return -1;
      if (b.role === "coordinator" && a.role !== "coordinator") return 1;
      return a.name.localeCompare(b.name);
    });
  };
  sortNodes(roots);
  for (const list of childrenByParent.values()) {
    sortNodes(list);
  }

  const subtreeWidthCache = new Map<string, number>();
  const measureSubtree = (id: string, visiting = new Set<string>()): number => {
    const cached = subtreeWidthCache.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return NODE_WIDTH;
    visiting.add(id);

    const children = childrenByParent.get(id) ?? [];
    if (children.length === 0) {
      subtreeWidthCache.set(id, NODE_WIDTH);
      return NODE_WIDTH;
    }

    let childrenSpan = 0;
    for (let idx = 0; idx < children.length; idx += 1) {
      if (idx > 0) childrenSpan += HORIZONTAL_GAP;
      childrenSpan += measureSubtree(children[idx]!.id, visiting);
    }
    const width = Math.max(NODE_WIDTH, childrenSpan);
    subtreeWidthCache.set(id, width);
    return width;
  };

  let totalRootsWidth = 0;
  for (let idx = 0; idx < roots.length; idx += 1) {
    if (idx > 0) totalRootsWidth += HORIZONTAL_GAP * 1.5;
    totalRootsWidth += measureSubtree(roots[idx]!.id);
  }

  const width = Math.max(520, Math.round(totalRootsWidth + GRAPH_PADDING * 2));
  const positioned: PositionedNode[] = [];
  const placed = new Set<string>();
  let maxDepth = 0;

  const placeSubtree = (node: SwarmGraphNode, leftX: number, depth: number) => {
    if (placed.has(node.id)) return;
    placed.add(node.id);
    if (depth > maxDepth) maxDepth = depth;

    const span = subtreeWidthCache.get(node.id) ?? NODE_WIDTH;
    const x = leftX + (span - NODE_WIDTH) / 2;
    const y = GRAPH_PADDING + depth * (NODE_HEIGHT + VERTICAL_GAP);
    positioned.push({ node, x, y });

    const children = childrenByParent.get(node.id) ?? [];
    if (children.length === 0) return;

    let childrenSpan = 0;
    for (let idx = 0; idx < children.length; idx += 1) {
      if (idx > 0) childrenSpan += HORIZONTAL_GAP;
      childrenSpan += subtreeWidthCache.get(children[idx]!.id) ?? NODE_WIDTH;
    }

    let cursorX = leftX + (span - childrenSpan) / 2;
    for (const child of children) {
      const childSpan = subtreeWidthCache.get(child.id) ?? NODE_WIDTH;
      placeSubtree(child, cursorX, depth + 1);
      cursorX += childSpan + HORIZONTAL_GAP;
    }
  };

  let rootCursorX = (width - totalRootsWidth) / 2;
  for (const root of roots) {
    const rootSpan = subtreeWidthCache.get(root.id) ?? NODE_WIDTH;
    placeSubtree(root, rootCursorX, 0);
    rootCursorX += rootSpan + HORIZONTAL_GAP * 1.5;
  }

  // Fallback for any nodes in a cycle that weren't reachable from roots.
  for (const node of nodes) {
    if (!placed.has(node.id)) {
      placeSubtree(node, rootCursorX, 0);
      rootCursorX += NODE_WIDTH + HORIZONTAL_GAP;
    }
  }

  const height = Math.max(
    320,
    (maxDepth + 1) * NODE_HEIGHT + maxDepth * VERTICAL_GAP + GRAPH_PADDING * 2,
  );

  return { positioned, width, height };
}

function buildSpawnEdgePath(source: PositionedNode, target: PositionedNode): string {
  const sx = source.x + NODE_WIDTH / 2;
  const startY = source.y + NODE_HEIGHT;
  const tx = target.x + NODE_WIDTH / 2;
  const endY = target.y - 2;
  const dy = Math.max(24, endY - startY);
  const c1y = startY + dy * 0.36;
  const c2y = endY - dy * 0.54;
  return `M ${sx} ${startY} C ${sx} ${c1y}, ${tx} ${c2y}, ${tx} ${endY}`;
}

function quadraticPoint(
  t: number,
  sx: number,
  sy: number,
  cx: number,
  cy: number,
  tx: number,
  ty: number,
): { readonly x: number; readonly y: number } {
  const u = 1 - t;
  return {
    x: u * u * sx + 2 * u * t * cx + t * t * tx,
    y: u * u * sy + 2 * u * t * cy + t * t * ty,
  };
}

function layoutMentionEdges(
  edges: ReadonlyArray<SwarmGraphEdge>,
  posById: ReadonlyMap<string, PositionedNode>,
  positionedNodes: ReadonlyArray<PositionedNode>,
): ReadonlyArray<PlacedMentionEdge> {
  const pairSet = new Set(edges.map((edge) => `${edge.source}->${edge.target}`));
  const nodeBoxes: ReadonlyArray<RectBox> = positionedNodes.map((entry) => ({
    x: entry.x,
    y: entry.y,
    width: NODE_WIDTH,
    height: NODE_HEIGHT,
  }));
  const placedPillBoxes: RectBox[] = [];
  const candidateTs = [0.5, 0.42, 0.58, 0.34, 0.66, 0.28, 0.72] as const;

  const placed: PlacedMentionEdge[] = [];
  for (const edge of edges) {
    const source = posById.get(edge.source);
    const target = posById.get(edge.target);
    if (!source || !target) continue;

    const sx = source.x + NODE_WIDTH / 2;
    const sy = source.y + NODE_HEIGHT / 2;
    const tx = target.x + NODE_WIDTH / 2;
    const ty = target.y + NODE_HEIGHT / 2;

    const dx = tx - sx;
    const dy = ty - sy;
    const dist = Math.max(1, Math.hypot(dx, dy));
    const hasReverse = pairSet.has(`${edge.target}->${edge.source}`);

    // Opposite-direction edges naturally get opposite normals (-dy, dx) vs (dy, -dx),
    // bowing symmetrically apart so bidirectional traffic stays legible.
    const curveOffset = hasReverse
      ? Math.min(72, Math.max(38, dist * 0.2))
      : Math.min(48, Math.max(26, dist * 0.14));
    const nx = -dy / dist;
    const ny = dx / dist;
    const cx = (sx + tx) / 2 + nx * curveOffset;
    const cy = (sy + ty) / 2 + ny * curveOffset;

    const pillWidth = edge.count >= 100 ? 38 : edge.count >= 10 ? 34 : 30;
    const pillHeight = 22;

    let bestPoint = quadraticPoint(0.5, sx, sy, cx, cy, tx, ty);
    for (const t of candidateTs) {
      const point = quadraticPoint(t, sx, sy, cx, cy, tx, ty);
      const box: RectBox = {
        x: point.x - pillWidth / 2,
        y: point.y - pillHeight / 2,
        width: pillWidth,
        height: pillHeight,
      };
      const hitsNode = nodeBoxes.some((nodeBox) => boxesOverlap(box, nodeBox, 4));
      const hitsPill = placedPillBoxes.some((pillBox) => boxesOverlap(box, pillBox, 5));
      if (!hitsNode && !hitsPill) {
        bestPoint = point;
        break;
      }
    }

    placedPillBoxes.push({
      x: bestPoint.x - pillWidth / 2,
      y: bestPoint.y - pillHeight / 2,
      width: pillWidth,
      height: pillHeight,
    });

    placed.push({
      edge,
      path: `M ${sx} ${sy} Q ${cx} ${cy}, ${tx} ${ty}`,
      labelX: bestPoint.x,
      labelY: bestPoint.y,
      pillWidth,
      pillHeight,
    });
  }

  return placed;
}

function hexStrokeClass(highlight: HiveCellHighlight, isSelected: boolean): string {
  if (isSelected) return "stroke-info";
  switch (highlight) {
    case "just_posted":
      return "stroke-info";
    case "completed":
      return "stroke-success";
    case "idle":
      return "stroke-border";
  }
}

function hexFillClass(highlight: HiveCellHighlight): string {
  switch (highlight) {
    case "just_posted":
      return "fill-info/10";
    case "completed":
      return "fill-success/8";
    case "idle":
      return "fill-card";
  }
}

function beeStatusDotClass(status: HiveBeeStatus): string {
  switch (status) {
    case "done":
      return "fill-success";
    case "working":
      return "fill-warning";
    case "waiting":
      return "fill-muted-foreground/55";
    case "killed":
      return "fill-destructive/55";
  }
}

export function SwarmGraphTab(props: {
  readonly swarm: Swarm;
  readonly onOpenMemberThread: (threadId: ThreadId) => void;
  readonly onFilterBoardByMember: (memberName: string) => void;
  readonly onMentionMember?: (memberName: string) => void;
}) {
  const { swarm, onOpenMemberThread, onFilterBoardByMember, onMentionMember } = props;
  const gt = useGT();

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    readonly pointerId: number;
    readonly startX: number;
    readonly startY: number;
    readonly originPanX: number;
    readonly originPanY: number;
  } | null>(null);

  const [viewMode, setViewMode] = useState<GraphViewMode>("hive");
  const [replayIndex, setReplayIndex] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [pacing, setPacing] = useState<ReplayPacing>("even");
  const [speed, setSpeed] = useState<ReplaySpeed>("1");

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [channelFilter, setChannelFilter] = useState<string>(ALL_CHANNELS_VALUE);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const totalMessages = swarm.messages.length;
  const effectiveReplayIndex =
    replayIndex === null ? totalMessages : Math.min(totalMessages, Math.max(0, replayIndex));
  const isLive = replayIndex === null || effectiveReplayIndex >= totalMessages;
  const activePlaying = isPlaying && effectiveReplayIndex < totalMessages;
  const replayedMessages = isLive ? swarm.messages : swarm.messages.slice(0, effectiveReplayIndex);
  const replaySpan = formatReplaySpan(replayedMessages);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives step playback timer only while user-initiated replay is playing
  useEffect(() => {
    if (!activePlaying) return;

    const speedMultiplier = Number(speed);
    let delayMs = Math.round(1000 / speedMultiplier);
    if (pacing === "realtime" && effectiveReplayIndex > 0) {
      const prevTs = Date.parse(swarm.messages[effectiveReplayIndex - 1]?.createdAt ?? "");
      const nextTs = Date.parse(swarm.messages[effectiveReplayIndex]?.createdAt ?? "");
      if (!Number.isNaN(prevTs) && !Number.isNaN(nextTs) && nextTs > prevTs) {
        delayMs = Math.round(Math.min(3000, Math.max(250, nextTs - prevTs)) / speedMultiplier);
      }
    }

    const timer = setTimeout(() => {
      const next = effectiveReplayIndex + 1;
      if (next >= totalMessages) {
        setIsPlaying(false);
        setReplayIndex(null);
      } else {
        setReplayIndex(next);
      }
    }, delayMs);

    return () => clearTimeout(timer);
  }, [activePlaying, effectiveReplayIndex, pacing, speed, swarm.messages, totalMessages]);

  const hiveScene = deriveHiveScene(swarm, replayedMessages, isLive);
  const mentionGraph = deriveSwarmGraph({
    members: swarm.members,
    messages: replayedMessages,
    channels: swarm.channels,
  });
  const {
    positioned,
    width: mentionWidth,
    height: mentionHeight,
  } = layoutGraphNodes(mentionGraph.nodes);
  const posById = new Map(positioned.map((entry) => [entry.node.id, entry]));

  const canvasWidth = viewMode === "hive" ? hiveScene.width : mentionWidth;
  const canvasHeight = viewMode === "hive" ? hiveScene.height : mentionHeight;

  const activeChannels = swarm.channels.filter((channel) => !channel.archived);
  const spawnEdges = mentionGraph.edges.filter((edge) => edge.kind === "spawn");
  const mentionEdges = mentionGraph.edges.filter(
    (edge) =>
      edge.kind === "mention" &&
      (channelFilter === ALL_CHANNELS_VALUE || edge.channels.includes(channelFilter)),
  );
  const placedMentionEdges = layoutMentionEdges(mentionEdges, posById, positioned);
  const visibleEdges: ReadonlyArray<SwarmGraphEdge> = [...spawnEdges, ...mentionEdges];

  const activeFocusId = hoveredNodeId ?? selectedNodeId;
  const selectedNode = selectedNodeId ? (posById.get(selectedNodeId)?.node ?? null) : null;
  const selectedMember = selectedNode
    ? (swarm.members.find((m) => m.name === selectedNode.name) ?? null)
    : null;
  const recentPostsForSelected = selectedNode
    ? replayedMessages
        .filter((m) => m.sender === selectedNode.name)
        .slice(-3)
        .reverse()
    : [];
  const outgoingForSelected = selectedNode
    ? mentionEdges.filter((edge) => edge.source === selectedNode.id)
    : [];
  const incomingForSelected = selectedNode
    ? mentionEdges.filter((edge) => edge.target === selectedNode.id)
    : [];

  const handleTogglePlay = () => {
    if (totalMessages === 0) return;
    if (activePlaying) {
      setIsPlaying(false);
      return;
    }
    if (isLive) {
      setReplayIndex(0);
    }
    setIsPlaying(true);
  };

  const handleStepBack = () => {
    setIsPlaying(false);
    setReplayIndex(Math.max(0, effectiveReplayIndex - 1));
  };

  const handleStepForward = () => {
    setIsPlaying(false);
    const next = Math.min(totalMessages, effectiveReplayIndex + 1);
    setReplayIndex(next >= totalMessages ? null : next);
  };

  const handleJumpStart = () => {
    setIsPlaying(false);
    setReplayIndex(0);
  };

  const handleJumpLive = () => {
    setIsPlaying(false);
    setReplayIndex(null);
  };

  const handleFitToView = () => {
    const container = viewportRef.current;
    if (!container) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const availableWidth = Math.max(160, container.clientWidth - 32);
    const availableHeight = Math.max(160, container.clientHeight - 32);
    const fitScale = Math.min(
      1.1,
      Math.min(availableWidth / canvasWidth, availableHeight / canvasHeight),
    );
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(fitScale.toFixed(2))));
    setZoom(clamped);
    setPan({ x: 0, y: 0 });
  };

  const handleResetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as Element).closest("[data-swarm-interactive='true']")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originPanX: pan.x,
      originPanY: pan.y,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setPan({
      x: drag.originPanX + (event.clientX - drag.startX),
      y: drag.originPanY + (event.clientY - drag.startY),
    });
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);
  };

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.1 : -0.1;
      setZoom((z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((z + delta).toFixed(2)))));
      return;
    }
    setPan((prev) => ({
      x: prev.x - event.deltaX,
      y: prev.y - event.deltaY,
    }));
  };

  const isEdgeHighlighted = (edge: SwarmGraphEdge): boolean => {
    if (hoveredEdgeId !== null) return edge.id === hoveredEdgeId;
    if (activeFocusId === null) return true;
    return edge.source === activeFocusId || edge.target === activeFocusId;
  };

  const handleSelectHiveCell = (cell: HiveCell) => {
    const firstMember = cell.bees[0]?.member;
    if (!firstMember) return;
    setSelectedNodeId((prev) => (prev === firstMember.name ? null : firstMember.name));
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-border/70 px-3 py-2">
        <div className="flex items-center gap-1.5">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            disabled={totalMessages === 0 || effectiveReplayIndex === 0}
            aria-label={gt`Jump to start`}
            onClick={handleJumpStart}
          >
            <SkipBackIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            disabled={totalMessages === 0 || effectiveReplayIndex === 0}
            aria-label={gt`Previous event`}
            onClick={handleStepBack}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="secondary"
            disabled={totalMessages === 0}
            aria-label={activePlaying ? gt`Pause replay` : gt`Play replay`}
            onClick={handleTogglePlay}
          >
            {activePlaying ? <PauseIcon /> : <PlayIcon />}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            disabled={totalMessages === 0 || isLive}
            aria-label={gt`Next event`}
            onClick={handleStepForward}
          >
            <ChevronRightIcon />
          </Button>

          <input
            type="range"
            min={0}
            max={Math.max(1, totalMessages)}
            value={totalMessages === 0 ? 0 : effectiveReplayIndex}
            disabled={totalMessages === 0}
            aria-label={gt`Timeline replay scrubber`}
            onChange={(event) => {
              const next = Number(event.target.value);
              setIsPlaying(false);
              setReplayIndex(next >= totalMessages ? null : next);
            }}
            className="mx-1 h-1.5 min-w-0 flex-1 cursor-pointer accent-foreground"
          />

          <Button
            size="micro"
            variant={isLive ? "secondary" : "ghost-muted"}
            onClick={handleJumpLive}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                isLive ? "bg-success" : "bg-muted-foreground/50",
              )}
            />
            <T>Live</T>
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
            <span className="font-medium tabular-nums text-foreground">
              <T>
                <Var>{effectiveReplayIndex}</Var> events
              </T>
            </span>
            <span>·</span>
            <span className="font-mono tabular-nums">
              <T>
                span <Var>{replaySpan}</Var>
              </T>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div
              className="inline-flex items-center rounded-lg border border-border/80 bg-muted/40 p-0.5"
              role="tablist"
              aria-label={gt`Graph view mode`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "hive"}
                onClick={() => {
                  setViewMode("hive");
                  setPan({ x: 0, y: 0 });
                }}
                className={cn(
                  "cursor-pointer rounded-md border px-2.5 py-0.5 text-2xs font-medium transition-colors",
                  viewMode === "hive"
                    ? "border-info bg-info/12 text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <T>Hive</T>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "mentions"}
                onClick={() => {
                  setViewMode("mentions");
                  setPan({ x: 0, y: 0 });
                }}
                className={cn(
                  "cursor-pointer rounded-md border px-2.5 py-0.5 text-2xs font-medium transition-colors",
                  viewMode === "mentions"
                    ? "border-info bg-info/12 text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <T>Mentions</T>
              </button>
            </div>

            {viewMode === "mentions" && activeChannels.length > 1 ? (
              <div className="w-28">
                <Select
                  value={channelFilter}
                  onValueChange={(value) => {
                    if (value !== null) setChannelFilter(value);
                  }}
                >
                  <SelectTrigger size="xs">
                    <SelectValue>
                      {channelFilter === ALL_CHANNELS_VALUE ? (
                        <T>All channels</T>
                      ) : (
                        `#${channelFilter}`
                      )}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={ALL_CHANNELS_VALUE}>
                      <T>All channels</T>
                    </SelectItem>
                    {activeChannels.map((channel) => (
                      <SelectItem key={channel.name} value={channel.name}>
                        <HashIcon className="mr-1 inline size-3" />
                        {channel.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}

            <div className="w-24">
              <Select
                value={pacing}
                onValueChange={(value) => {
                  if (value === "even" || value === "realtime") setPacing(value);
                }}
              >
                <SelectTrigger size="xs">
                  <SelectValue>
                    {pacing === "even" ? <T>Even pace</T> : <T>Real time</T>}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="even">
                    <T>Even pace</T>
                  </SelectItem>
                  <SelectItem value="realtime">
                    <T>Real time</T>
                  </SelectItem>
                </SelectPopup>
              </Select>
            </div>

            <div className="w-16">
              <Select
                value={speed}
                onValueChange={(value) => {
                  if (value === "0.5" || value === "1" || value === "2" || value === "4") {
                    setSpeed(value);
                  }
                }}
              >
                <SelectTrigger size="xs">
                  <SelectValue>{speed}×</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="0.5">0.5×</SelectItem>
                  <SelectItem value="1">1×</SelectItem>
                  <SelectItem value="2">2×</SelectItem>
                  <SelectItem value="4">4×</SelectItem>
                </SelectPopup>
              </Select>
            </div>

            <div className="flex items-center gap-0.5">
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Zoom out`}
                onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Number((z - 0.15).toFixed(2))))}
              >
                <ZoomOutIcon />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Zoom in`}
                onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Number((z + 0.15).toFixed(2))))}
              >
                <ZoomInIcon />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Fit graph to view`}
                onClick={handleFitToView}
              >
                <Maximize2Icon />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Reset view`}
                onClick={handleResetView}
              >
                <RotateCcwIcon />
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div
        ref={viewportRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onWheel={handleWheel}
        className={cn(
          "relative min-h-0 flex-1 overflow-hidden bg-muted/20",
          isDragging ? "cursor-grabbing" : "cursor-grab",
        )}
      >
        <div
          className="flex h-full w-full origin-center items-center justify-center"
          style={{
            transform: `translate3d(${Math.round(pan.x)}px, ${Math.round(pan.y)}px, 0) scale(${zoom})`,
          }}
        >
          {viewMode === "hive" ? (
            <svg
              width={hiveScene.width}
              height={hiveScene.height}
              viewBox={`0 0 ${hiveScene.width} ${hiveScene.height}`}
              className="shrink-0 select-none overflow-visible"
              role="img"
              aria-label={gt`Swarm honeycomb hive graph`}
            >
              <defs>
                <marker
                  id="swarm-arrow-waiting"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" className="fill-warning" />
                </marker>
              </defs>

              <g>
                {hiveScene.cells.map((cell) => {
                  const isCellSelected =
                    selectedNodeId !== null &&
                    cell.bees.some((bee) => bee.member.name === selectedNodeId);
                  const hexPoints = flatTopHexPoints(cell.cx, cell.cy, HIVE_HEX_RADIUS);
                  const titleLines = cell.kind === "workstream" ? wrapHexTitle(cell.title, 17) : [];
                  const visibleBees = cell.bees.slice(0, 3);
                  const beeCount = visibleBees.length;
                  const beePixelSize = beeCount >= 3 ? 2.2 : beeCount === 2 ? 2.6 : 3.1;
                  const beeSpacing = beeCount >= 3 ? 46 : beeCount === 2 ? 58 : 0;

                  return (
                    <g
                      key={cell.id}
                      data-swarm-interactive="true"
                      className="cursor-pointer"
                      onClick={() => handleSelectHiveCell(cell)}
                    >
                      <title>
                        {cell.title} ({cell.doneCount}/{cell.totalCount})
                      </title>
                      <polygon
                        points={hexPoints}
                        className={cn(
                          hexFillClass(cell.highlight),
                          hexStrokeClass(cell.highlight, isCellSelected),
                          "transition-colors",
                        )}
                        strokeWidth={isCellSelected ? 2.5 : 2}
                        strokeLinejoin="round"
                      />

                      {cell.kind === "coordinator" ? (
                        <>
                          <QueenBeeSprite x={cell.cx} y={cell.cy - 14} pixelSize={3.3} />
                          <text
                            x={cell.cx}
                            y={cell.cy + 26}
                            textAnchor="middle"
                            className="fill-foreground text-sm font-semibold"
                          >
                            {gt`Coordinator`}
                          </text>
                          <text
                            x={cell.cx}
                            y={cell.cy + 45}
                            textAnchor="middle"
                            className="fill-muted-foreground font-mono text-xs"
                          >
                            {gt`Done ${{ done: cell.doneCount }} / ${{ total: cell.totalCount }}`}
                          </text>
                        </>
                      ) : (
                        <>
                          {titleLines[0] ? (
                            <text
                              x={cell.cx}
                              y={cell.cy - 54}
                              textAnchor="middle"
                              className="fill-foreground text-xs font-semibold"
                            >
                              {titleLines[0]}
                            </text>
                          ) : null}
                          {titleLines[1] ? (
                            <text
                              x={cell.cx}
                              y={cell.cy - 39}
                              textAnchor="middle"
                              className="fill-foreground text-xs font-semibold"
                            >
                              {titleLines[1]}
                            </text>
                          ) : null}
                          <text
                            x={cell.cx}
                            y={cell.cy - 54 + titleLines.length * 15 + 2}
                            textAnchor="middle"
                            className="fill-muted-foreground font-mono text-2xs"
                          >
                            {cell.doneCount}/{cell.totalCount}
                          </text>

                          {visibleBees.map((bee, idx) => {
                            const bx = cell.cx + (idx - (beeCount - 1) / 2) * beeSpacing;
                            const by = cell.cy + 14;
                            const isBeeSelected = selectedNodeId === bee.member.name;
                            return (
                              <g
                                key={bee.member.name}
                                data-swarm-interactive="true"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setSelectedNodeId((prev) =>
                                    prev === bee.member.name ? null : bee.member.name,
                                  );
                                }}
                              >
                                <title>
                                  @{bee.member.name} ({bee.member.state})
                                </title>
                                <WorkerBeeSprite
                                  name={bee.member.name}
                                  x={bx}
                                  y={by}
                                  pixelSize={beePixelSize}
                                />
                                <circle
                                  cx={bx + beePixelSize * 5.2}
                                  cy={by - beePixelSize * 3.6}
                                  r={3.2}
                                  className={beeStatusDotClass(bee.status)}
                                />
                                <text
                                  x={bx}
                                  y={by + 25}
                                  textAnchor="middle"
                                  className={cn(
                                    "font-mono text-2xs",
                                    isBeeSelected
                                      ? "fill-foreground font-semibold"
                                      : "fill-muted-foreground",
                                  )}
                                >
                                  {truncateNodeName(bee.member.name, beeCount > 1 ? 8 : 11)}
                                </text>
                              </g>
                            );
                          })}

                          {cell.bees.length > 3 ? (
                            <text
                              x={cell.cx}
                              y={cell.cy + 58}
                              textAnchor="middle"
                              className="fill-muted-foreground font-mono text-3xs"
                            >
                              +{cell.bees.length - 3}
                            </text>
                          ) : null}
                        </>
                      )}
                    </g>
                  );
                })}
              </g>

              {hiveScene.waitingArrows.length > 0 ? (
                <g>
                  {hiveScene.waitingArrows.map((arrow) => (
                    <line
                      key={arrow.id}
                      x1={arrow.x1}
                      y1={arrow.y1}
                      x2={arrow.x2}
                      y2={arrow.y2}
                      className="stroke-warning"
                      strokeWidth={2}
                      strokeDasharray="5 4"
                      markerEnd="url(#swarm-arrow-waiting)"
                    >
                      <title>{arrow.label}</title>
                    </line>
                  ))}
                </g>
              ) : null}
            </svg>
          ) : (
            <svg
              width={mentionWidth}
              height={mentionHeight}
              viewBox={`0 0 ${mentionWidth} ${mentionHeight}`}
              className="shrink-0 select-none overflow-visible"
              role="img"
              aria-label={gt`Swarm hierarchy and communication graph`}
            >
              <defs>
                <marker
                  id="swarm-arrow-spawn"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" className="fill-muted-foreground/70" />
                </marker>
                <filter id="swarm-card-shadow" x="-8%" y="-12%" width="116%" height="132%">
                  <feDropShadow
                    dx="0"
                    dy="1"
                    stdDeviation="2"
                    floodColor="currentColor"
                    floodOpacity="0.06"
                  />
                </filter>
              </defs>

              <g>
                {placedMentionEdges.map(({ edge, path }) => {
                  const active = isEdgeHighlighted(edge);
                  const isDirectHover = hoveredEdgeId === edge.id;
                  return (
                    <path
                      key={edge.id}
                      d={path}
                      fill="none"
                      className={cn(
                        "transition-opacity",
                        isDirectHover ? "stroke-info" : "stroke-info/80",
                        active ? "opacity-100" : "opacity-15",
                      )}
                      strokeWidth={isDirectHover ? 2.5 : 1.9}
                      strokeDasharray="6 5"
                      strokeLinecap="round"
                    />
                  );
                })}
              </g>

              <g>
                {spawnEdges.map((edge) => {
                  const source = posById.get(edge.source);
                  const target = posById.get(edge.target);
                  if (!source || !target) return null;
                  const active = isEdgeHighlighted(edge);
                  return (
                    <path
                      key={edge.id}
                      d={buildSpawnEdgePath(source, target)}
                      fill="none"
                      className={cn(
                        "stroke-muted-foreground/65 transition-opacity",
                        active ? "opacity-100" : "opacity-20",
                      )}
                      strokeWidth={2}
                      markerEnd="url(#swarm-arrow-spawn)"
                    />
                  );
                })}
              </g>

              <g>
                {placedMentionEdges.map(({ edge, labelX, labelY, pillWidth, pillHeight }) => {
                  const active = isEdgeHighlighted(edge);
                  const isDirectHover = hoveredEdgeId === edge.id;
                  return (
                    <g
                      key={`pill:${edge.id}`}
                      data-swarm-interactive="true"
                      transform={`translate(${labelX}, ${labelY})`}
                      className={cn(
                        "cursor-default transition-opacity",
                        active ? "opacity-100" : "opacity-20",
                      )}
                      onMouseEnter={() => setHoveredEdgeId(edge.id)}
                      onMouseLeave={() => setHoveredEdgeId(null)}
                    >
                      <title>
                        @{edge.source} → @{edge.target}: {edge.count}
                      </title>
                      <rect
                        x={-pillWidth / 2}
                        y={-pillHeight / 2}
                        width={pillWidth}
                        height={pillHeight}
                        rx={pillHeight / 2}
                        className={cn(
                          "fill-card",
                          isDirectHover ? "stroke-info" : "stroke-info/85",
                        )}
                        strokeWidth={isDirectHover ? 2 : 1.5}
                      />
                      <text
                        textAnchor="middle"
                        dominantBaseline="central"
                        className="fill-info-foreground font-mono text-2xs font-semibold"
                      >
                        {edge.count}
                      </text>
                    </g>
                  );
                })}
              </g>

              <g>
                {positioned.map(({ node, x, y }) => {
                  const color = memberColor(node.name);
                  const isSelected = selectedNodeId === node.id;
                  const isHovered = hoveredNodeId === node.id;
                  const isKilled = node.state === "killed";
                  const isDimmed =
                    (hoveredEdgeId !== null &&
                      !placedMentionEdges.some(
                        (item) =>
                          item.edge.id === hoveredEdgeId &&
                          (item.edge.source === node.id || item.edge.target === node.id),
                      )) ||
                    (hoveredEdgeId === null &&
                      activeFocusId !== null &&
                      activeFocusId !== node.id &&
                      !visibleEdges.some(
                        (e) =>
                          (e.source === activeFocusId && e.target === node.id) ||
                          (e.target === activeFocusId && e.source === node.id),
                      ));

                  return (
                    <g
                      key={node.id}
                      data-swarm-interactive="true"
                      transform={`translate(${x}, ${y})`}
                      className={cn(
                        "cursor-pointer transition-opacity",
                        isDimmed ? "opacity-35" : isKilled ? "opacity-60" : "opacity-100",
                      )}
                      onMouseEnter={() => setHoveredNodeId(node.id)}
                      onMouseLeave={() => setHoveredNodeId(null)}
                      onClick={() =>
                        setSelectedNodeId((prev) => (prev === node.id ? null : node.id))
                      }
                    >
                      <title>
                        @{node.name} ({node.state}): {node.postCount}p · ↓{node.mentionInCount} ↑
                        {node.mentionOutCount}
                      </title>

                      <rect
                        width={NODE_WIDTH}
                        height={NODE_HEIGHT}
                        rx={NODE_RADIUS}
                        filter="url(#swarm-card-shadow)"
                        className={cn(
                          "fill-card",
                          isSelected
                            ? "stroke-info"
                            : isHovered
                              ? "stroke-foreground/35"
                              : "stroke-border",
                        )}
                        strokeWidth={isSelected ? 2 : 1.25}
                      />

                      <circle cx={30} cy={NODE_HEIGHT / 2} r={18} className={color.svgFill} />
                      <text
                        x={30}
                        y={NODE_HEIGHT / 2}
                        textAnchor="middle"
                        dominantBaseline="central"
                        className={cn("text-xs font-semibold tracking-tight", color.svgText)}
                      >
                        {memberInitials(node.name)}
                      </text>

                      {node.state === "stopped" ? (
                        <circle
                          cx={NODE_WIDTH - 18}
                          cy={22}
                          r={5}
                          className="fill-card stroke-muted-foreground/60"
                          strokeWidth={2}
                        />
                      ) : (
                        <circle
                          cx={NODE_WIDTH - 18}
                          cy={22}
                          r={5.5}
                          className={memberStateSvgFillClass(node.state)}
                        />
                      )}

                      <text x={58} y={30} className="fill-foreground text-sm font-semibold">
                        {truncateNodeName(node.name)}
                      </text>

                      <text x={58} y={51} className="fill-muted-foreground font-mono text-xs">
                        {node.postCount}p · ↓{node.mentionInCount} ↑{node.mentionOutCount}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>
          )}
        </div>

        <div className="pointer-events-none absolute bottom-2 left-2 flex flex-wrap items-center gap-2 text-3xs text-muted-foreground">
          {viewMode === "hive" ? (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-background/90 px-2 py-0.5 backdrop-blur-xs">
                <span className="inline-block h-0.5 w-3.5 bg-success" />
                <T>Completed task</T>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-background/90 px-2 py-0.5 backdrop-blur-xs">
                <span className="inline-block h-0.5 w-3.5 bg-info" />
                <T>Just posted</T>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-background/90 px-2 py-0.5 backdrop-blur-xs">
                <span className="inline-block h-0.5 w-3.5 border-t-2 border-dashed border-warning" />
                <T>Waiting on</T>
              </span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-background/90 px-2 py-0.5 backdrop-blur-xs">
                <span className="inline-block h-0.5 w-3.5 bg-muted-foreground/70" />
                <T>Hierarchy</T>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-background/90 px-2 py-0.5 backdrop-blur-xs">
                <span className="inline-block h-0.5 w-3.5 border-t-2 border-dashed border-info" />
                <T>@mention traffic</T>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-background/90 px-2 py-0.5 backdrop-blur-xs">
                <span className="size-2 rounded-full bg-warning" />
                <T>Working</T>
                <span className="ml-1 size-2 rounded-full bg-muted-foreground/55" />
                <T>Waiting</T>
              </span>
            </>
          )}
        </div>
      </div>

      {selectedNode ? (
        <div className="border-t border-border bg-card p-3 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-foreground">@{selectedNode.name}</span>
              <Badge size="sm" variant={memberStateBadgeVariant(selectedNode.state)}>
                <span
                  className={cn("size-1.5 rounded-full", memberStateDotClass(selectedNode.state))}
                />
                {selectedNode.state}
              </Badge>
              <Badge size="sm" variant="outline">
                {selectedNode.workspace}
              </Badge>
              {selectedNode.addedBy ? (
                <Badge size="sm" variant="outline">
                  <T>
                    by @<Var>{selectedNode.addedBy}</Var>
                  </T>
                </Badge>
              ) : null}
            </div>
            <Button
              size="icon-tiny"
              variant="ghost-muted"
              aria-label={gt`Close inspector`}
              onClick={() => setSelectedNodeId(null)}
            >
              <XIcon />
            </Button>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
            <span>
              <T>
                Model: <Var>{selectedNode.modelLabel ?? gt`Inherited`}</Var>
              </T>
            </span>
            <span>·</span>
            <span className="font-mono">
              {selectedNode.postCount}p · ↓{selectedNode.mentionInCount} ↑
              {selectedNode.mentionOutCount}
            </span>
            {selectedNode.state === "waiting" || selectedNode.state === "stopped" ? (
              <>
                <span>·</span>
                <span className="text-foreground/80">
                  <T>Reusable: wakes on @mention</T>
                </span>
              </>
            ) : null}
          </div>

          {outgoingForSelected.length > 0 || incomingForSelected.length > 0 ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
              {outgoingForSelected.length > 0 ? (
                <span>
                  <T>Sent:</T>{" "}
                  {outgoingForSelected.map((edge) => `@${edge.target} (${edge.count})`).join(", ")}
                </span>
              ) : null}
              {incomingForSelected.length > 0 ? (
                <span>
                  <T>Received:</T>{" "}
                  {incomingForSelected.map((edge) => `@${edge.source} (${edge.count})`).join(", ")}
                </span>
              ) : null}
            </div>
          ) : null}

          {selectedMember && recentPostsForSelected.length > 0 ? (
            <div className="mt-2 space-y-1">
              {recentPostsForSelected.map((post) => (
                <div
                  key={post.seq}
                  className="truncate rounded bg-muted/40 px-2 py-1 text-2xs text-muted-foreground"
                >
                  <span className="mr-1.5 font-mono font-medium text-foreground">#{post.seq}</span>
                  {post.text}
                </div>
              ))}
            </div>
          ) : null}

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {selectedNode.name !== SWARM_COORDINATOR_NAME && selectedNode.role !== "coordinator" ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => onOpenMemberThread(selectedNode.threadId)}
              >
                <ExternalLinkIcon />
                <T>Open Thread</T>
              </Button>
            ) : null}
            {onMentionMember && selectedNode.state !== "killed" ? (
              <Button
                size="xs"
                variant="secondary"
                onClick={() => onMentionMember(selectedNode.name)}
              >
                <AtSignIcon />
                <T>
                  Mention @<Var>{selectedNode.name}</Var>
                </T>
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="outline"
              onClick={() => onFilterBoardByMember(selectedNode.name)}
            >
              <FilterIcon />
              <T>Filter Board</T>
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
