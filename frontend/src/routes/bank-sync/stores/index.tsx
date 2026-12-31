import { createFileRoute } from "@tanstack/react-router";
import { MissingStoresPage } from "./components";

export const Route = createFileRoute("/bank-sync/stores/")({ component: MissingStoresPage });
