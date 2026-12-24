import { type SyntheticEvent, useState } from "react";
import { LuCheck, LuTrash2, LuUndo2 } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogBody } from "@/components/ui/Dialog";
import {
	glassDialogBody,
	GlassDialogContent,
	GlassDialogFooter,
	GlassDialogHeader,
} from "@/components/ui/GlassDialog";
import { MoneyField } from "@/components/ui/MoneyField";
import type { CreditPurchase } from "@/lib/api";
import { getLocalDateKey } from "@/lib/date";

/** A statement charge is refunded as a plain credit: there are no installments or splits to choose. */
export function ChargeRefundDialog({
	initialValues,
	onDelete,
	onOpenChange,
	onSubmit,
	pending,
	purchase,
}: {
	initialValues?: { amount?: number; date?: string };
	onDelete?: () => Promise<void>;
	onOpenChange: (open: boolean) => void;
	onSubmit: (data: { amount: number; date: string }) => Promise<unknown>;
	pending: boolean;
	/** The charge being refunded, or the refund row being edited. */
	purchase: CreditPurchase;
}) {
	const isEditing = Boolean(purchase.isRefund);
	const [amount, setAmount] = useState(
		String(
			initialValues?.amount ??
				(isEditing ? Math.abs(purchase.totalAmount) : (purchase.refundableAmount ?? "")),
		),
	);
	const [date, setDate] = useState(
		initialValues?.date ?? (isEditing ? purchase.purchaseDate.slice(0, 10) : getLocalDateKey()),
	);
	const value = Number(amount);
	const submit = async (event: SyntheticEvent<HTMLFormElement>) => {
		event.preventDefault();
		await onSubmit({ amount: value, date });
		onOpenChange(false);
	};

	return (
		<Dialog onOpenChange={onOpenChange} open>
			<GlassDialogContent>
				<GlassDialogHeader
					description={`O valor é creditado na fatura da data informada. ${purchase.description}`}
					icon={<LuUndo2 aria-hidden="true" className="size-[18px]" />}
					title={isEditing ? "Editar reembolso" : "Registrar reembolso"}
				/>
				<form className="flex min-h-0 min-w-0 flex-1 flex-col" onSubmit={submit}>
					<DialogBody className="m-0 min-h-0 flex-1">
						<div className={glassDialogBody}>
							<MoneyField
								currencyCode={purchase.bookingCurrency ?? "BRL"}
								id="charge-refund-amount"
								label="Valor do reembolso"
								onValueChange={setAmount}
								value={amount}
							/>
							<DateField
								autoComplete="off"
								id="charge-refund-date"
								label="Data do reembolso"
								name="charge-refund-date"
								onValueChange={setDate}
								value={date}
							/>
						</div>
					</DialogBody>
					<GlassDialogFooter>
						<Button onClick={() => onOpenChange(false)} size="xl" type="button" variant="outline">
							Descartar
						</Button>
						{onDelete ? (
							<ConfirmActionButton
								aria-label="Excluir reembolso"
								confirmation="Excluir este reembolso permanentemente?"
								disabled={pending}
								onConfirm={onDelete}
								size="xl"
								type="button"
								variant="destructive"
							>
								<LuTrash2 aria-hidden="true" className="size-4" />
								Excluir
							</ConfirmActionButton>
						) : null}
						<Button disabled={pending || !(value > 0) || !date} size="xl" type="submit">
							<LuCheck aria-hidden="true" className="size-4" />
							{isEditing ? "Salvar reembolso" : "Registrar reembolso"}
						</Button>
					</GlassDialogFooter>
				</form>
			</GlassDialogContent>
		</Dialog>
	);
}
