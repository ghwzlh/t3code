import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { readCospanDelegation } from "./cospanDelegation";

function send(toolName: string, input: unknown) {
  return readCospanDelegation({ type: "dynamic_tool", toolName, input });
}

describe("readCospanDelegation", () => {
  it("names the harness behind a prefixed cospan_send", () => {
    expect(
      send("mcp__plugin_cospan_cospan__cospan_send", { to: "codex", prompt: "Review the parser" }),
    ).toEqual({
      harness: "codex",
      agentName: "Codex",
      driverKind: ProviderDriverKind.make("codex"),
    });
  });

  it("reads dotted and bare tool names", () => {
    expect(send("cospan.cospan_send", { to: "claude" })?.agentName).toBe("Claude");
    expect(send("cospan_send", { to: "agy" })?.driverKind).toBe(
      ProviderDriverKind.make("antigravity"),
    );
  });

  it("keeps a harness without a bundled logo identifiable", () => {
    expect(send("cospan_send", { to: "dsh" })).toMatchObject({ agentName: "DeepSeek Harness" });
  });

  it("leaves other cospan calls and unknown targets alone", () => {
    expect(send("cospan_wait", { id: "job-1" })).toBeNull();
    expect(send("cospan_send", { to: "unknown" })).toBeNull();
    expect(send("cospan_send", { prompt: "no target" })).toBeNull();
  });

  it("ignores non-tool items", () => {
    expect(
      readCospanDelegation({
        type: "assistant_message",
        toolName: "cospan_send",
        input: { to: "codex" },
      }),
    ).toBeNull();
  });
});
