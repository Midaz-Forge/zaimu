import { createFileRoute } from "@tanstack/react-router";
import { AccountPage } from "@/routes/account/components/AccountPage";

export const Route = createFileRoute("/account/")({ component: AccountPage });
