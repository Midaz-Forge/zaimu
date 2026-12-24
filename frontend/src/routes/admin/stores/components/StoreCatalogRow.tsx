import { useState } from "react";
import { LuPencil } from "react-icons/lu";
import { StoreEditDialog } from "@/components/stores";
import { Button } from "@/components/ui/Button";
import type { StorePageItem } from "@/lib/api";

export function StoreCatalogRow({ store }: { store: StorePageItem }) {
	const [editing, setEditing] = useState(false);
	return (
		<article className="flex min-w-0 items-center gap-3 rounded-xl border p-4">
			<h3 className="min-w-0 flex-1 font-semibold break-words">{store.name}</h3>
			<span className="text-muted-foreground min-w-0 truncate text-sm">{store.tags?.join(", ")}</span>
			<Button
				aria-label={`Editar ${store.name}`}
				onClick={() => setEditing(true)}
				size="icon-sm"
				variant="outline"
			>
				<LuPencil />
			</Button>
			<StoreEditDialog mode="admin" onOpenChange={setEditing} open={editing} storeName={store.name} />
		</article>
	);
}
