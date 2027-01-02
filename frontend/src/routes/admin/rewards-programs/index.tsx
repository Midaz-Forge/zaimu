import { createFileRoute } from "@tanstack/react-router";
import { RewardsProgramsPage } from "./components";

export const Route = createFileRoute("/admin/rewards-programs/")({ component: RewardsProgramsPage });
