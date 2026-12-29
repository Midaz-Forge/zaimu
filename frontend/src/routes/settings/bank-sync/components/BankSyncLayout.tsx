import type { ComponentProps, ReactNode } from "react";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScrollArea } from "@/components/ui/ScrollArea";
import { useMediaQuery } from "@/hooks/use-media-query";

export function BankSyncLayout({
	backTo = "/settings",
	children,
	description = "Conecte seus bancos e importe seu histórico automaticamente.",
	title = "Sincronização bancária",
}: { children: ReactNode } & Partial<
	Pick<ComponentProps<typeof PageHeader>, "backTo" | "description" | "title">
>) {
	const isMobile = useMediaQuery("(max-width: 1023px)");
	const content = (
		<PageContainer className="space-y-6">
			<PageHeader backTo={backTo} description={description} title={title} />
			{children}
		</PageContainer>
	);
	return isMobile ? content : <ScrollArea className="h-dvh min-h-0">{content}</ScrollArea>;
}
