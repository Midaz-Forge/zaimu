import { type SyntheticEvent, useState } from "react";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/Dialog";
import { FormField } from "@/components/ui/FormField";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import type { CreditPurchase } from "@/lib/api";
import { formatLocalDate, formatLocalTime } from "@/lib/date";
import { createCurrencyFormatter } from "@/lib/format-currency";

export function AssociateCreditPurchaseFeeDialog({
	onOpenChange,
	onSubmit,
	open,
	pending,
	purchase,
	targets,
}: {
	onOpenChange: (open: boolean) => void;
	onSubmit: (targetId: string, name: string) => Promise<unknown>;
	open: boolean;
	pending: boolean;
	purchase: CreditPurchase;
	/** Purchases of the same statement that can receive the fee, newest first; the list keeps this order. */
	targets: CreditPurchase[];
}) {
	const currency = createCurrencyFormatter(purchase.bookingCurrency ?? "BRL");
	const [targetId, setTargetId] = useState("");
	const [name, setName] = useDebouncedInput(purchase.description ?? "", () => undefined);
	const trimmedName = name.trim();
	const submit = async (event: SyntheticEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!targetId || !trimmedName || pending) return;
		try {
			await onSubmit(targetId, trimmedName);
			onOpenChange(false);
		} catch {
			// The mutation reports the error; keep the dialog open to pick another purchase.
		}
	};
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent className="max-w-lg">
				<DialogHeader>
					<DialogTitle>Associar como taxa</DialogTitle>
					<DialogDescription>
						{purchase.description} ({currency.format(purchase.installmentAmount)}) deixa de ser
						uma compra e passa a ser uma taxa da compra escolhida. O identificador do banco é
						mantido, então ela não volta na próxima sincronização.
					</DialogDescription>
				</DialogHeader>
				<form className="flex min-h-0 min-w-0 flex-1 flex-col gap-5" onSubmit={submit}>
					<DialogBody>
						<FormField
							id="fee-name"
							label="Título da taxa"
							maxLength={100}
							onChange={event => setName(event.currentTarget.value)}
							placeholder="Ex: IOF"
							required
							value={name}
						/>
						<CustomSelect
							label="Compra que recebe a taxa"
							onValueChange={setTargetId}
							options={targets.map(target => ({
								keywords: [target.description ?? ""],
								label: [
									target.description,
									[formatLocalDate(target.purchaseDate), formatLocalTime(target.time)]
										.filter(Boolean)
										.join(" "),
									currency.format(target.installmentAmount),
								].join(" · "),
								value: target.id,
							}))}
							placeholder="Selecione a compra"
							required
							searchable
							sortOptions={false}
							value={targetId}
						/>
					</DialogBody>
					<DialogFooter>
						<Button onClick={() => onOpenChange(false)} type="button" variant="outline">
							Cancelar
						</Button>
						<Button disabled={!targetId || !trimmedName || pending} type="submit">
							Associar
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
