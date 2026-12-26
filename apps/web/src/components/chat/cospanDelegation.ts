import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";

/**
 * The Cospan MCP server dispatches work to an external harness and returns at once. Its tool call
 * is the only record T3 sees of that delegation, so name the target agent from the call itself.
 */
export type CospanHarness = "agy" | "claude" | "codex" | "dsh" | "grok";

const COSPAN_HARNESSES: Record<
  CospanHarness,
  { readonly agentName: string; readonly driverKind: ProviderDriverKind }
> = {
  agy: { agentName: "Antigravity", driverKind: ProviderDriverKind.make("antigravity") },
  claude: { agentName: "Claude", driverKind: ProviderDriverKind.make("claudeAgent") },
  codex: { agentName: "Codex", driverKind: ProviderDriverKind.make("codex") },
  // No bundled logo for these harnesses; their initials name the agent.
  dsh: { agentName: "DeepSeek Harness", driverKind: ProviderDriverKind.make("dsh") },
  grok: { agentName: "Grok", driverKind: ProviderDriverKind.make("grok") },
};

export interface CospanDelegation {
  readonly harness: CospanHarness;
  readonly agentName: string;
  readonly driverKind: ProviderDriverKind;
}

// Claude reports MCP tools as `mcp__server__tool`, Codex as `server.tool`, others bare.
function bareToolName(toolName: string): string {
  const underscored = toolName.lastIndexOf("__");
  const dotted = toolName.lastIndexOf(".");
  return (
    underscored > dotted ? toolName.slice(underscored + 2) : toolName.slice(dotted + 1)
  ).trim();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isCospanHarness(value: string): value is CospanHarness {
  return Object.hasOwn(COSPAN_HARNESSES, value);
}

export function readCospanDelegation(payload: {
  readonly type: string;
  readonly toolName?: string | null;
  readonly input?: unknown;
}): CospanDelegation | null {
  if (payload.type !== "dynamic_tool" || !payload.toolName) return null;
  if (bareToolName(payload.toolName) !== "cospan_send") return null;
  const input = asRecord(payload.input);
  const target = typeof input?.to === "string" ? input.to.trim().toLowerCase() : "";
  if (!isCospanHarness(target)) return null;
  const harness = COSPAN_HARNESSES[target];
  return {
    harness: target,
    agentName: harness.agentName,
    driverKind: harness.driverKind,
  };
}
