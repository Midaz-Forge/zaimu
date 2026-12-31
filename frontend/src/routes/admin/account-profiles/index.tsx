import { createFileRoute } from "@tanstack/react-router";
import { AccountProfilesPage } from "./components";

export const Route = createFileRoute("/admin/account-profiles/")({
	component: AccountProfilesPage,
});
