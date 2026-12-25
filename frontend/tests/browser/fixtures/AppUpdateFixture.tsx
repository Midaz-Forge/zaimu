import "@/index.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { DesktopUpdateBanner } from "@/components/desktop";
import { installUpdateBeforeLaunch } from "@/lib/native-updater";

declare global {
	interface Window {
		commands: string[];
	}
}

const root = document.getElementById("root")!;
await installUpdateBeforeLaunch(root);
createRoot(root).render(
	<QueryClientProvider client={new QueryClient()}>
		<DesktopUpdateBanner />
	</QueryClientProvider>,
);
