import { createFileRoute } from "@tanstack/react-router";
import { PreferencesPage } from "@/routes/preferences/components/PreferencesPage";

export const Route = createFileRoute("/preferences/")({ component: PreferencesPage });
