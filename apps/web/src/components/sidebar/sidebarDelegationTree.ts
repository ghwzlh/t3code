import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

/** Deeper rows keep the deepest indent so the tree stays readable in a narrow sidebar. */
export const SIDEBAR_DELEGATION_TREE_MAX_DEPTH = 3;

export interface SidebarDelegationTree {
  /** Direct delegated children, newest first. */
  readonly childrenByParentKey: ReadonlyMap<string, ReadonlyArray<EnvironmentThreadShell>>;
  readonly parentKeyByKey: ReadonlyMap<string, string>;
}

export const EMPTY_SIDEBAR_DELEGATION_TREE: SidebarDelegationTree = {
  childrenByParentKey: new Map(),
  parentKeyByKey: new Map(),
};

export function sidebarThreadKey(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

/**
 * A thread the sidebar may nest: a T3-delegated subagent or a task delegated from a linked
 * environment. Side chats, workflow steps, archived threads and roots stay at their own level.
 */
function delegationParentKey(thread: EnvironmentThreadShell): string | null {
  if (thread.archivedAt !== null) return null;
  if (thread.lineage.sideChat === true || thread.lineage.workflowStep === true) return null;
  if (thread.lineage.relationshipToParent === "subagent") {
    const parentThreadId = thread.lineage.parentThreadId;
    return parentThreadId === null
      ? null
      : scopedThreadKey(scopeThreadRef(thread.environmentId, parentThreadId));
  }
  const delegatedFrom = thread.delegatedFrom;
  return delegatedFrom == null
    ? null
    : scopedThreadKey(scopeThreadRef(delegatedFrom.environmentId, delegatedFrom.threadId));
}

/**
 * Groups each delegated thread under the thread that started it. Only parents present in `threads`
 * hold children; a child whose parent the list cannot show stays out of the tree, exactly as it
 * stays out of the sidebar's own list.
 */
export function buildSidebarDelegationTree(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): SidebarDelegationTree {
  if (threads.length === 0) return EMPTY_SIDEBAR_DELEGATION_TREE;
  const threadByKey = new Map<string, EnvironmentThreadShell>();
  for (const thread of threads) threadByKey.set(sidebarThreadKey(thread), thread);

  const parentKeyByKey = new Map<string, string>();
  const childrenByParentKey = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of threads) {
    const key = sidebarThreadKey(thread);
    const parentKey = delegationParentKey(thread);
    if (parentKey === null || parentKey === key || !threadByKey.has(parentKey)) continue;
    // Guard against a corrupted lineage cycle: walking up must reach a root.
    let ancestor: string | null = parentKey;
    const seen = new Set<string>([key]);
    while (ancestor !== null && !seen.has(ancestor)) {
      seen.add(ancestor);
      ancestor = parentKeyOfKey(ancestor, threadByKey);
    }
    if (ancestor !== null) continue;
    parentKeyByKey.set(key, parentKey);
    const siblings = childrenByParentKey.get(parentKey);
    if (siblings === undefined) childrenByParentKey.set(parentKey, [thread]);
    else siblings.push(thread);
  }

  for (const siblings of childrenByParentKey.values()) {
    siblings.sort(
      (left, right) =>
        Date.parse(right.updatedAt) - Date.parse(left.updatedAt) ||
        left.title.localeCompare(right.title),
    );
  }
  return { childrenByParentKey, parentKeyByKey };
}

function parentKeyOfKey(
  key: string,
  threadByKey: ReadonlyMap<string, EnvironmentThreadShell>,
): string | null {
  const thread = threadByKey.get(key);
  return thread === undefined ? null : delegationParentKey(thread);
}

/** The delegated ancestors of `key`, nearest first, so an opened child reveals its path. */
export function delegationAncestorKeys(
  tree: SidebarDelegationTree,
  key: string,
): ReadonlyArray<string> {
  const ancestors: string[] = [];
  const seen = new Set<string>([key]);
  let parent = tree.parentKeyByKey.get(key);
  while (parent !== undefined && !seen.has(parent)) {
    ancestors.push(parent);
    seen.add(parent);
    parent = tree.parentKeyByKey.get(parent);
  }
  return ancestors;
}

/** The rows under `key`, depth-first in display order, capped at the tree's display depth. */
export function delegationSubtreeKeys(
  tree: SidebarDelegationTree,
  key: string,
  parentDepth = 0,
): ReadonlyArray<{ readonly key: string; readonly depth: number }> {
  const depth = parentDepth + 1;
  if (depth > SIDEBAR_DELEGATION_TREE_MAX_DEPTH) return [];
  const rows: Array<{ key: string; depth: number }> = [];
  for (const child of tree.childrenByParentKey.get(key) ?? []) {
    const childKey = sidebarThreadKey(child);
    rows.push({ key: childKey, depth });
    rows.push(...delegationSubtreeKeys(tree, childKey, depth));
  }
  return rows;
}
