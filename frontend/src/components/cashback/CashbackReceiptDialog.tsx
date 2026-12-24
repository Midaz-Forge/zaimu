import { decimalToUnits } from "@zaimu/finance/asset-amount";
import { useState } from "react";
import { LuCalendarClock, LuCheck } from "react-icons/lu";
import { AssetAmountField } from "@/components/ui/AssetAmountField";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/DateField";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/Dialog";
import { getLocalDateKey } from "@/lib/date";
import { showToast } from "@/stores";
import { type CashbackReward, useConfirmCashback, usePostponeCashback } from "./use-cashback";

/** Confirms a draft with what was really received, or moves its estimate. */
export function CashbackReceiptDialog({
	mode,
	onClose,
	reward,
}: {
	mode: "confirm" | "postpone";
	onClose: () => void;
	reward: CashbackReward;
}) {
	const confirming = mode === "confirm";
	const today = getLocalDateKey();
	const [amount, setAmount] = useState(reward.expectedAmount ?? "");
	const [date, setDate] = useState(confirming ? today : (reward.estimatedDate ?? today));
	const [error, setError] = useState("");
	const confirm = useConfirmCashback();
	const postpone = usePostponeCashback();
	const pending = confirm.isPending || postpone.isPending;
	const settle = {
		onError: (failure: Error) => setError(failure.message),
		onSuccess: () => {
			showToast(confirming ? "Cashback confirmado." : "Estimativa alterada.", "positive");
			onClose();
		},
	};
	const submit = () => {
		if (!date || date < reward.purchaseDate) return setError("Informe uma data a partir da compra.");
		if (!confirming) return postpone.mutate({ estimatedDate: date, id: reward.id }, settle);
		let received = 0n;
		try {
			received = decimalToUnits(amount, reward.assetCode);
		} catch {
			// Reported below with the other invalid amounts.
		}
		if (received <= 0n) return setError("Informe o valor recebido.");
		confirm.mutate({ amount, date, id: reward.id }, settle);
	};
	return (
		<Dialog onOpenChange={open => !open && onClose()} open>
			<DialogContent className="sm:max-w-md">
				<form
					className="contents"
					onSubmit={event => {
						event.preventDefault();
						// Opened from a purchase form: React would also submit that one.
						event.stopPropagation();
						submit();
					}}
				>
					<DialogHeader>
						<DialogTitle>{confirming ? "Confirmar cashback" : "Mudar estimativa"}</DialogTitle>
						<DialogDescription>
							{reward.name}
							{reward.storeName ? ` - ${reward.storeName}` : ""}
						</DialogDescription>
					</DialogHeader>
					<DialogBody>
						<div className="grid gap-4">
							{confirming && (
								<AssetAmountField
									assetCode={reward.assetCode}
									id="cashback-received"
									label="Valor recebido"
									onValueChange={setAmount}
									required
									value={amount}
								/>
							)}
							<DateField
								id="cashback-date"
								label={confirming ? "Data em que caiu" : "Nova estimativa"}
								min={reward.purchaseDate}
								name="cashback-date"
								onValueChange={setDate}
								required
								value={date}
							/>
							{error && (
								<p className="text-destructive m-0 text-sm" role="alert">
									{error}
								</p>
							)}
						</div>
					</DialogBody>
					<DialogFooter>
						<Button disabled={pending} onClick={onClose} type="button" variant="outline">
							Cancelar
						</Button>
						<Button disabled={pending} type="submit">
							{confirming ? <LuCheck /> : <LuCalendarClock />}
							{confirming ? "Confirmar" : "Salvar"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
