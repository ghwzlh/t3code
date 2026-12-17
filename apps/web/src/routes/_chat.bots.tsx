import { createFileRoute } from "@tanstack/react-router";

import { BotsPage } from "../components/bots/BotsPage";

export const Route = createFileRoute("/_chat/bots")({
  validateSearch: (raw: Record<string, unknown>): { bot?: string; environment?: string } => ({
    ...(typeof raw.bot === "string" && raw.bot.trim() ? { bot: raw.bot.trim() } : {}),
    ...(typeof raw.environment === "string" && raw.environment
      ? { environment: raw.environment }
      : {}),
  }),
  component: BotsRoute,
});

function BotsRoute() {
  const search = Route.useSearch();
  return <BotsPage botId={search.bot} environment={search.environment} />;
}
