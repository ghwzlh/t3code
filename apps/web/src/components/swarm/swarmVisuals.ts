import type {
  SwarmMember,
  SwarmMemberState,
  SwarmPlanTaskStatus,
  SwarmStatus,
} from "@t3tools/contracts/swarm";

const MEMBER_PALETTE = [
  {
    bg: "bg-success/15",
    text: "text-success-foreground",
    svgFill: "fill-success/15",
    svgText: "fill-success-foreground",
  },
  {
    bg: "bg-warning/15",
    text: "text-warning-foreground",
    svgFill: "fill-warning/15",
    svgText: "fill-warning-foreground",
  },
  {
    bg: "bg-info/15",
    text: "text-info-foreground",
    svgFill: "fill-info/15",
    svgText: "fill-info-foreground",
  },
  {
    bg: "bg-primary/15",
    text: "text-primary",
    svgFill: "fill-primary/15",
    svgText: "fill-primary",
  },
  {
    bg: "bg-destructive/15",
    text: "text-destructive-foreground",
    svgFill: "fill-destructive/15",
    svgText: "fill-destructive-foreground",
  },
  {
    bg: "bg-secondary",
    text: "text-secondary-foreground",
    svgFill: "fill-secondary",
    svgText: "fill-secondary-foreground",
  },
] as const;

export function memberColor(name: string) {
  if (name === "coordinator") {
    return {
      bg: "bg-info/15",
      text: "text-info-foreground",
      svgFill: "fill-info/15",
      svgText: "fill-info-foreground",
    };
  }
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return MEMBER_PALETTE[Math.abs(hash) % MEMBER_PALETTE.length]!;
}

export function memberInitials(name: string): string {
  const parts = name.split(/[-_]/u).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

export function memberStateDotClass(state: SwarmMemberState): string {
  switch (state) {
    case "working":
      return "bg-warning";
    case "waiting":
      return "bg-muted-foreground/55";
    case "stopped":
      return "bg-muted-foreground/35";
    case "killed":
      return "bg-destructive/55";
  }
}

export function memberStateSvgFillClass(state: SwarmMemberState): string {
  switch (state) {
    case "working":
      return "fill-warning";
    case "waiting":
      return "fill-muted-foreground/55";
    case "stopped":
      return "fill-muted-foreground/35";
    case "killed":
      return "fill-destructive/55";
  }
}

export function memberStateBadgeVariant(
  state: SwarmMemberState,
): "success" | "warning" | "secondary" {
  switch (state) {
    case "working":
      return "warning";
    case "waiting":
    case "stopped":
    case "killed":
      return "secondary";
  }
}

export function swarmStatusBadgeVariant(
  status: SwarmStatus,
): "success" | "warning" | "info" | "secondary" {
  switch (status) {
    case "active":
      return "success";
    case "paused":
      return "warning";
    case "completed":
      return "info";
    case "archived":
      return "secondary";
  }
}

export function planTaskStatusBadgeVariant(
  status: SwarmPlanTaskStatus,
): "secondary" | "info" | "success" | "error" {
  switch (status) {
    case "pending":
      return "secondary";
    case "in_progress":
      return "info";
    case "done":
      return "success";
    case "blocked":
      return "error";
  }
}

export function formatSwarmTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function memberModelLabel(
  member: Pick<SwarmMember, "modelSelection">,
  inheritedLabel: string,
): string {
  if (!member.modelSelection) return inheritedLabel;
  return member.modelSelection.model;
}
