import { createFileRoute } from "@tanstack/react-router";
import { SharingPage } from "@/routes/sharing/components/SharingPage";

export const Route = createFileRoute("/sharing/")({ component: SharingPage });
