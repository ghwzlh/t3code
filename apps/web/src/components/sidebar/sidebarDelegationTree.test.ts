import { describe, expect, it } from "vite-plus/test";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import {
  buildSidebarDelegationTree,
  delegationAncestorKeys,
  delegationSubtreeKeys,
  sidebarThreadKey,
} from "./sidebarDelegationTree";

interface ThreadOptions {
  readonly parentThreadId?: string | null;
  readonly relationship?: "fork" | "subagent" | null;
  readonly delegatedFrom?: { readonly environmentId: string; readonly threadId: string } | null;
  readonly environmentId?: string;
  readonly archivedAt?: string | null;
  readonly updatedAt?: string;
  readonly sideChat?: boolean;
  readonly workflowStep?: boolean;
}

function thread(id: string, options: ThreadOptions = {}): EnvironmentThreadShell {
  const {
    parentThreadId = null,
    relationship = null,
    delegatedFrom = null,
    environmentId = "environment-a",
    archivedAt = null,
    updatedAt = "2026-01-01T00:00:00.000Z",
    sideChat = false,
    workflowStep = false,
  } = options;
  return {
    environmentId,
    id,
    title: id,
    archivedAt,
    updatedAt,
    lineage: {
      parentThreadId,
      relationshipToParent: relationship,
      rootThreadId: parentThreadId ?? id,
      ...(sideChat ? { sideChat: true } : {}),
      ...(workflowStep ? { workflowStep: true } : {}),
    },
    delegatedFrom:
      delegatedFrom === null ? null : { ...delegatedFrom, title: delegatedFrom.threadId },
  } as unknown as EnvironmentThreadShell;
}

describe("buildSidebarDelegationTree", () => {
  it("nests delegated children under their parent, newest first", () => {
    const tree = buildSidebarDelegationTree([
      thread("root", { updatedAt: "2026-01-03T00:00:00.000Z" }),
      thread("older", {
        relationship: "subagent",
        parentThreadId: "root",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
      thread("newer", {
        relationship: "subagent",
        parentThreadId: "root",
        updatedAt: "2026-01-02T00:00:00.000Z",
      }),
      thread("unrelated"),
    ]);

    expect(
      tree.childrenByParentKey.get(sidebarThreadKey(thread("root")))?.map((row) => row.id),
    ).toEqual(["newer", "older"]);
    expect(tree.parentKeyByKey.get(sidebarThreadKey(thread("older")))).toBe(
      sidebarThreadKey(thread("root")),
    );
    expect(tree.childrenByParentKey.has(sidebarThreadKey(thread("unrelated")))).toBe(false);
  });

  it("keeps side chats, workflow steps, archived threads and forks out of the tree", () => {
    const tree = buildSidebarDelegationTree([
      thread("root"),
      thread("side", { relationship: "subagent", parentThreadId: "root", sideChat: true }),
      thread("step", { relationship: "subagent", parentThreadId: "root", workflowStep: true }),
      thread("gone", {
        relationship: "subagent",
        parentThreadId: "root",
        archivedAt: "2026-01-02T00:00:00.000Z",
      }),
      thread("fork", { relationship: "fork", parentThreadId: "root" }),
    ]);

    expect(tree.childrenByParentKey.size).toBe(0);
  });

  it("drops a child whose parent is not listed", () => {
    const tree = buildSidebarDelegationTree([
      thread("orphan", { relationship: "subagent", parentThreadId: "missing" }),
    ]);
    expect(tree.childrenByParentKey.size).toBe(0);
    expect(tree.parentKeyByKey.size).toBe(0);
  });

  it("nests a task delegated from a linked environment when its parent is listed", () => {
    const parent = thread("remote-parent", { environmentId: "environment-b" });
    const child = thread("child", {
      delegatedFrom: { environmentId: "environment-b", threadId: "remote-parent" },
    });
    const tree = buildSidebarDelegationTree([parent, child]);

    expect(tree.childrenByParentKey.get(sidebarThreadKey(parent))?.map((row) => row.id)).toEqual([
      "child",
    ]);
  });

  it("refuses a lineage cycle instead of nesting it", () => {
    const tree = buildSidebarDelegationTree([
      thread("a", { relationship: "subagent", parentThreadId: "b" }),
      thread("b", { relationship: "subagent", parentThreadId: "a" }),
    ]);
    expect(tree.childrenByParentKey.size).toBe(0);
  });

  it("walks ancestors and subtrees for expanding an opened row", () => {
    const tree = buildSidebarDelegationTree([
      thread("root"),
      thread("child", { relationship: "subagent", parentThreadId: "root" }),
      thread("grandchild", { relationship: "subagent", parentThreadId: "child" }),
    ]);

    expect(delegationAncestorKeys(tree, sidebarThreadKey(thread("grandchild")))).toEqual([
      sidebarThreadKey(thread("child")),
      sidebarThreadKey(thread("root")),
    ]);
    expect(
      delegationSubtreeKeys(tree, sidebarThreadKey(thread("root"))).map((row) => row.depth),
    ).toEqual([1, 2]);
  });
});
