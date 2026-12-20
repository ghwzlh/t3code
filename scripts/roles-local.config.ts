import { scenarioConfig, T3_HOME as baseHome } from "./e2e.config.ts";

export { APP_DIR, MOBILE } from "./e2e.config.ts";
export const T3_HOME = baseHome + "-roles-033ac3";
export const MOBILE_T3_HOME = T3_HOME + "-mobile";
export default scenarioConfig(T3_HOME);
