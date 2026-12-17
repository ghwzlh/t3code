import type { EnvironmentId, ServerConfig } from "@t3tools/contracts";

/** Rooms UI renders only while some connected environment advertises the capability. */
export function roomsNavigationAvailable(
  configs: ReadonlyMap<EnvironmentId, ServerConfig>,
): boolean {
  for (const config of configs.values()) {
    if (config.environment.capabilities.rooms === true) return true;
  }
  return false;
}
