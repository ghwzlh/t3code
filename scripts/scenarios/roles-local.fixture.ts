import { T3_HOME } from "../roles-local.config.ts";
import { createScenarioTest } from "./t3.ts";

export {
  WEB,
  environmentId,
  makeState,
  rpcClient,
  runPromise,
  type T3,
  type T3State,
  type T3Thread,
} from "./t3.ts";
export const test = createScenarioTest(T3_HOME);
