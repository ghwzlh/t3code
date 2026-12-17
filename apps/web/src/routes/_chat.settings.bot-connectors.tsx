import { createFileRoute } from "@tanstack/react-router";

import { BotConnectorsSettings } from "../components/settings/BotConnectorsSettings";

export const Route = createFileRoute("/_chat/settings/bot-connectors")({
  component: BotConnectorsSettings,
});
