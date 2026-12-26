import { describe, expect, it } from "@effect/vitest";

import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";

import {
  DEFAULT_NAVIGATION_TAB_CAPACITY,
  enabledNavigationTabs,
  NAVIGATION_TAB_ORDER,
  overflowNavigationTabs,
  resolveHiddenNavigationTabs,
  resolveNavigationTabOrder,
  toggleNavigationTabVisibility,
  visibleNavigationTabs,
  withNavigationTabCapabilities,
} from "./navigationTabs.ts";
import { roomsNavigationAvailable } from "./roomsNavigation.ts";

function configWithRooms(rooms: boolean | undefined): ServerConfig {
  return {
    environment: { capabilities: rooms === undefined ? {} : { rooms } },
  } as ServerConfig;
}

describe("navigationTabs", () => {
  it("defaults to Chats, Rooms, PRs in the bar and Usage and Issues in Settings overflow", () => {
    expect(resolveNavigationTabOrder(undefined)).toEqual(NAVIGATION_TAB_ORDER);
    expect(visibleNavigationTabs(undefined, undefined, DEFAULT_NAVIGATION_TAB_CAPACITY)).toEqual([
      "threads",
      "rooms",
      "pullRequests",
    ]);
    expect(overflowNavigationTabs(undefined, undefined, DEFAULT_NAVIGATION_TAB_CAPACITY)).toEqual([
      "usage",
      "issues",
    ]);
  });

  it("completes partial or unknown saved orders without duplicates", () => {
    expect(resolveNavigationTabOrder(["issues", "unknown", "threads", "issues"])).toEqual([
      "issues",
      "threads",
      "rooms",
      "pullRequests",
      "usage",
    ]);
  });

  it("toggles visibility and promotes overflow tabs into the bar", () => {
    const hidden = toggleNavigationTabVisibility([], "usage");
    expect(resolveHiddenNavigationTabs(hidden)).toEqual(["usage"]);
    expect(enabledNavigationTabs(NAVIGATION_TAB_ORDER, hidden)).toEqual([
      "threads",
      "rooms",
      "pullRequests",
      "issues",
    ]);
    expect(visibleNavigationTabs(NAVIGATION_TAB_ORDER, hidden)).toEqual([
      "threads",
      "rooms",
      "pullRequests",
    ]);
    expect(overflowNavigationTabs(NAVIGATION_TAB_ORDER, hidden)).toEqual(["issues"]);
    expect(toggleNavigationTabVisibility(hidden, "usage")).toEqual([]);
  });

  it("places Rooms directly after Chats", () => {
    expect(NAVIGATION_TAB_ORDER.slice(0, 2)).toEqual(["threads", "rooms"]);
  });

  it("drops Rooms when no environment advertises the capability", () => {
    const order = ["threads", "rooms", "pullRequests"] as const;
    expect(withNavigationTabCapabilities(order, false)).toEqual(["threads", "pullRequests"]);
    expect(withNavigationTabCapabilities(order, true)).toEqual(order);
  });

  it("finds the rooms capability across connected environments", () => {
    const environmentId = "local" as EnvironmentId;
    expect(roomsNavigationAvailable(new Map([[environmentId, configWithRooms(undefined)]]))).toBe(
      false,
    );
    expect(roomsNavigationAvailable(new Map([[environmentId, configWithRooms(false)]]))).toBe(
      false,
    );
    expect(roomsNavigationAvailable(new Map([[environmentId, configWithRooms(true)]]))).toBe(true);
  });
});
