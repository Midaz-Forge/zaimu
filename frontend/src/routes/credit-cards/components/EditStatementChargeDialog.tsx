import { type SyntheticEvent, useState } from "react";
import { LuCheck, LuPencil } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogBody } from "@/components/ui/Dialog";
import { FormField } from "@/components/ui/FormField";
import {
	glassDialogBody,
	GlassDialogContent,
	GlassDialogFooter,
	GlassDialogHeader,
} from "@/components/ui/GlassDialog";
import { MoneyField } from "@/components/ui/MoneyField";
import { TimeField } from "@/components/ui/TimeField";
import { CatSpinner } from "@/components/ui/ZaimuLoader";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import type { CreditPurchase } from "@/lib/api";
import { runDialogSave } from "@/lib/dialog-save";
import type { CreditPurchaseDetailsUpdate } from "./EditCreditPurchaseDialog";

/** A statement charge (interest, IOF, fees) only has text, value, date and time. */
export function EditStatementChargeDialog({
	charge,
	onOpenChange,
	onSubmit,
	open,
	pending,
}: {
	charge: CreditPurchase;
	onOpenChange: (open: boolean) => void;
	onSubmit: (data: CreditPurchaseDetailsUpdate) => Promise<unknown>;
	open: boolean;
	pending: boolean;
}) {
	const isSynced = charge.isSynced === true;
	const [description, setDescription] = useDebouncedInput(charge.description, () => undefined);
	const [amount, setAmount] = useState(String(charge.totalAmount));
	const [date, setDate] = useState(charge.purchaseDate.slice(0, 10));
	const [time, setTime] = useState(charge.time ?? "");

	const submit = (event: SyntheticEvent<HTMLFormElement>) => {
		event.preventDefault();
		runDialogSave(
			onSubmit({
				description: description.trim(),
				installments: 1,
				purchaseDate: isSynced ? charge.purchaseDate.slice(0, 10) : date,
				tags: [],
				time: time || null,
				totalAmount: isSynced ? charge.totalAmount : Number(amount),
			}),
			() => onOpenChange(false),
			"Salvando encargo…",
		);
	};

	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<GlassDialogContent>
				<GlassDialogHeader
					description={
						isSynced
							? "Valor e data são confirmados pela instituição."
							: "Juros, impostos e tarifas."
					}
					icon={<LuPencil aria-hidden="true" className="size-[18px]" />}
					title="Editar encargo"
				/>
				<form className="flex min-h-0 min-w-0 flex-1 flex-col" onSubmit={submit}>
					<DialogBody className="m-0 min-h-0 flex-1">
						<div className={glassDialogBody}>
							<FormField
								autoComplete="off"
								id="statement-charge-description"
								label="Descrição"
								name="statement-charge-description"
								onChange={event => setDescription(event.currentTarget.value)}
								placeholder="Ex: IOF internacional"
								type="text"
								value={description}
							/>
							<MoneyField
								currencyCode={charge.bookingCurrency ?? "BRL"}
								disabled={isSynced}
								id="statement-charge-amount"
								label="Valor"
								onValueChange={setAmount}
								required
								value={amount}
							/>
							<DateField
								autoComplete="off"
								disabled={isSynced}
								id="statement-charge-date"
								label="Data"
								name="statement-charge-date"
								onValueChange={setDate}
								required
								value={date}
							/>
							<TimeField
								id="statement-charge-time"
								label="Horário"
								name="statement-charge-time"
								onValueChange={setTime}
								placeholder="14:30"
								value={time}
							/>
						</div>
					</DialogBody>
					<GlassDialogFooter>
						<Button onClick={() => onOpenChange(false)} size="xl" type="button" variant="outline">
							Descartar
						</Button>
						<Button disabled={pending || !(Number(amount) > 0) || !date} size="xl" type="submit">
							{pending ? (
								<CatSpinner size={20} />
							) : (
								<LuCheck aria-hidden="true" className="size-4" />
							)}
							{pending ? "Salvando…" : "Salvar"}
						</Button>
					</GlassDialogFooter>
				</form>
			</GlassDialogContent>
		</Dialog>
	);
}
