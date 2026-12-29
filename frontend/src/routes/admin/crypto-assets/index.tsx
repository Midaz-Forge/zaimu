import { createFileRoute } from "@tanstack/react-router";
import { CryptoAssetsPage } from "./components";
export const Route = createFileRoute("/admin/crypto-assets/")({ component: CryptoAssetsPage });
