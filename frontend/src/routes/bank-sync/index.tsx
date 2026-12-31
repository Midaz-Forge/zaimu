import { createFileRoute } from "@tanstack/react-router";
import { BankSyncPage } from "@/routes/bank-sync/components/BankSyncPage";

export const Route = createFileRoute("/bank-sync/")({ component: BankSyncPage });
