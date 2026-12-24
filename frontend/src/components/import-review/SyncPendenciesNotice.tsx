import { LuInfo } from "react-icons/lu";
import type { CreditCardImportItem } from "@/lib/api";
import { syncPendencyLabel } from "@/lib/sync-pendencies";

/** Tells why bank sync did not approve the item on its own. */
export function SyncPendenciesNotice({ pendencies }: { pendencies: CreditCardImportItem["syncPendencies"] }) {
	if (!pendencies?.length) return null;
	return (
		<p className="text-muted-foreground m-0 flex basis-full items-start gap-1.5 text-xs">
			<LuInfo aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
			<span className="min-w-0">
				Não aprovado automaticamente: {pendencies.map(syncPendencyLabel).join("; ")}.
			</span>
		</p>
	);
}
