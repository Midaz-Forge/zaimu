import { useQuery } from "@tanstack/react-query";
import { type ComponentProps, useState } from "react";
import { dataService } from "@/lib/dataService";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth";
import { StoreEditDialog } from "./StoreEditDialog";
import { StoreSelect } from "./StoreSelect";

/** Store of an entry: puts first the stores with the CNPJ the bank gave for it, and takes edit suggestions. */
export function StorePicker({
	entryId,
	...props
}: Omit<ComponentProps<typeof StoreSelect>, "label" | "onEdit" | "onOpenChange" | "suggested"> & {
	/** Transaction, purchase or import item being edited, when it already exists. */
	entryId?: string;
}) {
	const identity = useCacheIdentity();
	const signedIn = useAuthStore(state => Boolean(state.user));
	const [open, setOpen] = useState(false);
	const [editing, setEditing] = useState(false);
	const suggested = useQuery({
		enabled: open && signedIn && identity !== null && entryId !== undefined,
		queryFn: () => dataService.stores.getSuggested(entryId!),
		queryKey: [...queryKeys.stores.all(identity!), "suggested", entryId],
	});
	return (
		<>
			<StoreSelect
				{...props}
				onEdit={signedIn ? () => setEditing(true) : undefined}
				onOpenChange={setOpen}
				suggested={suggested.data}
			/>
			{signedIn && (
				<StoreEditDialog
					mode="suggest"
					onOpenChange={setEditing}
					open={editing}
					storeName={props.value}
				/>
			)}
		</>
	);
}
