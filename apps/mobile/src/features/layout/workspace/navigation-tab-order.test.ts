import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";
import {
  NAVIGATION_TAB_ORDER,
  effectiveHiddenNavigationTabs,
  visibleNavigationTabs,
  withNavigationTabCapabilities,
} from "./navigation-tab-order";
import { roomsNavigationAvailable } from "./rooms-navigation";

function configWithRooms(rooms: boolean | undefined): ServerConfig {
  return {
    environment: { capabilities: rooms === undefined ? {} : { rooms } },
  } as ServerConfig;
}

describe("navigation tab order", () => {
  it("keeps the other shared entry available when its remembered holder is hidden", () => {
    const hidden = effectiveHiddenNavigationTabs(
      ["usage", "pullRequests"],
      "threads",
      "pullRequests",
    );
    expect(visibleNavigationTabs(undefined, hidden)).toEqual(["threads", "rooms", "issues"]);
    const activeHidden = effectiveHiddenNavigationTabs(["issues"], "issues", "issues");
    expect(visibleNavigationTabs(undefined, activeHidden)).toEqual([
      "threads",
      "rooms",
      "pullRequests",
      "usage",
    ]);
    expect(
      visibleNavigationTabs(
        undefined,
        effectiveHiddenNavigationTabs(["issues", "pullRequests"], "threads", "issues"),
      ),
    ).toEqual(["threads", "rooms", "usage"]);
    expect(
      visibleNavigationTabs(undefined, effectiveHiddenNavigationTabs([], "threads", "issues")),
    ).toEqual(["threads", "rooms", "issues", "usage"]);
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
