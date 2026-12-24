import { DebtSplitEditor } from "@/components/debts";
import { StorePicker, useStoreTags } from "@/components/stores";
import { TagPicker } from "@/components/tags";
import { CheckboxField } from "@/components/ui/CheckboxField";
import type { DebtSplitInput } from "@/lib/api";
import type { UnifiedRecurringDraft } from "./unified-types";
export function RecurrenceOptionalFields({
	draft,
	set,
	debtEnabled,
	setDebtEnabled,
	debtSplit,
	setDebtSplit,
	disabled,
	isNew,
	ownerId,
}: {
	draft: UnifiedRecurringDraft;
	set: <K extends keyof UnifiedRecurringDraft>(key: K, value: UnifiedRecurringDraft[K]) => void;
	debtEnabled: boolean;
	setDebtEnabled: (value: boolean) => void;
	debtSplit: DebtSplitInput;
	setDebtSplit: (value: DebtSplitInput) => void;
	disabled: boolean;
	/** A new recurrence also takes the tags of its store. */
	isNew: boolean;
	/** Whose tags and debt people are offered (`""` for the user). */
	ownerId?: string;
}) {
	const withStoreTags = useStoreTags();
	const debtAllowed = !["TRANSFER", "CARD_PAYMENT"].includes(draft.movement);
	return (
		<div className="space-y-4">
			<div className="grid gap-4 sm:grid-cols-2">
				<div className="grid gap-2">
					<StorePicker
						appearance="flow"
						disabled={disabled}
						onValueChange={(value, storeTags) => {
							set("storeName", value);
							if (isNew) set("tags", withStoreTags(draft.tags, storeTags));
						}}
						value={draft.storeName}
					/>
				</div>
				<div className="grid gap-2">
					<TagPicker
						appearance="flow"
						disabled={disabled}
						onValueChange={value => set("tags", value)}
						ownerId={ownerId}
						value={draft.tags}
					/>
				</div>
			</div>
			{debtAllowed && (
				<div className="space-y-3">
					<CheckboxField
						checkboxProps={{
							checked: debtEnabled,
							disabled,
							onCheckedChange: checked => setDebtEnabled(checked === true),
						}}
					>
						Vincular pessoa ou repartir valor
					</CheckboxField>
					{debtEnabled && (
						<>
							<DebtSplitEditor
								amount={Number(draft.amount) || 0}
								disabled={disabled}
								onChange={setDebtSplit}
								ownerId={ownerId || undefined}
								value={debtSplit}
							/>
							<p className="text-muted-foreground text-xs">
								Para quitação, escolha pessoa e atribua valor integral. Recorrência mantém
								valor após saldo zerar e pode inverter saldo da dívida.
							</p>
						</>
					)}
				</div>
			)}
		</div>
	);
}
