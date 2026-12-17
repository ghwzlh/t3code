import { createFileRoute } from "@tanstack/react-router";

import { RolesSettingsPage } from "../components/rooms/RolesSettingsPage";

export const Route = createFileRoute("/_chat/settings/roles")({ component: RolesSettingsPage });
