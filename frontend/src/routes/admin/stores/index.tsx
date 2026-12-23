import { createFileRoute } from "@tanstack/react-router";
import { StoresPage } from "./components";
export const Route = createFileRoute("/admin/stores/")({ component: StoresPage });
