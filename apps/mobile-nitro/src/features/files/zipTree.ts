import { zipDownloadTimeLeft as timeLeft } from "@t3tools/client-runtime/mobile/zip-tree";
import { m } from "../../i18n/messages.ts";

export * from "@t3tools/client-runtime/mobile/zip-tree";

export const zipDownloadTimeLeft: typeof timeLeft = (input, resolve) =>
  timeLeft(input, resolve ?? m);
