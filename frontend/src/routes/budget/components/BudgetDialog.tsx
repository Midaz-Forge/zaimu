import { useQuery } from "@tanstack/react-query";
import { budgetGroupKey, groupBudgets, isMonthlyAdjustment } from "@zaimu/finance/monthly-budget";
import { useState } from "react";
import { LuLayers, LuPencil, LuTriangleAlert, LuWallet } from "react-icons/lu";
import {
	CreateForField,
	ownerKey,
	rowsOwnedBy,
	sameOwnerRows,
	useOwnerLabel,
	writableRows,
} from "@/components/sharing";
import { StorePicker } from "@/components/stores";
import { TagPicker } from "@/components/tags";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { DateField } from "@/components/ui/DateField";
import { Dialog, DialogBody } from "@/components/ui/Dialog";
import { glassDialogBody, GlassDialogContent, GlassDialogHeader } from "@/components/ui/GlassDialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { ownerView } from "@/lib/api";
import type { MonthlyBudget, MonthlyBudgetInput } from "@/lib/monthly-budget-service";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { cn } from "@/lib/utils";
import { useCurrencyStore } from "@/stores/currency";
import { budgetLabel, budgetSourceOrder, budgetSources } from "./budget-display";
import { budgetDraftError, budgetHierarchyError, isBudgetTaken } from "./budget-plan";
import { budgetHint } from "./budget-styles";
import { BudgetAmountField } from "./BudgetAmountField";
import { BudgetChipPicker } from "./BudgetChipPicker";
import { BudgetCurrencyField } from "./BudgetCurrencyField";
import { BudgetFormError } from "./BudgetFormError";
import { BudgetFormFooter } from "./BudgetFormFooter";

const INDEPENDENT = "none";
const sourceHints: Partial<Record<MonthlyBudget["source"], string>> = {
	STORE: "Despesas da loja escolhida abatem este orçamento.",
	UNCATEGORIZED: "Apenas para organização, sem conciliação automática de despesas.",
};

/** Creates or edits a plan of the general budget. */
export function BudgetDialog({
	budgets: viewBudgets = [],
	item,
	month,
	onClose,
	onSave,
	pending,
}: {
	budgets?: MonthlyBudget[];
	item?: MonthlyBudget;
	month: string;
	onClose: () => void;
	onSave: (value: MonthlyBudgetInput) => void;
	pending: boolean;
}) {
	const ownerLabel = useOwnerLabel();
	const creating = !item;
	const [ownerId, setOwnerId] = useState("");
	const [error, setError] = useState<string>();
	const identity = useCacheIdentity();
	// The page's list follows the chosen view, which may leave out the owner the plan is created for.
	const ownerBudgets = useQuery({
		enabled: !!identity && !!ownerId,
		queryFn: () => ownerView.budgets(ownerId),
		queryKey: [...queryKeys.budgets.list(identity!), "owner", ownerId],
	});
	const budgets = ownerId ? (ownerBudgets.data ?? []) : viewBudgets;
	const currency = useCurrencyStore(state => state.currency);
	const [draft, setDraft] = useState<MonthlyBudgetInput>(() =>
		item
			? {
					amount: item.amount,
					currency: item.currency,
					endMonth: item.endMonth,
					matchTitle: item.matchTitle ?? null,
					name: item.name,
					parentBudgetId: item.parentBudgetId ?? null,
					source: item.source,
					startMonth: item.startMonth,
					storeName: item.storeName,
					tag: item.tag,
				}
			: {
					amount: 0,
					currency,
					endMonth: null,
					matchTitle: null,
					name: "",
					parentBudgetId: null,
					source: "UNCATEGORIZED",
					startMonth: month,
					storeName: null,
					tag: null,
				},
	);
	const change = (patch: Partial<MonthlyBudgetInput>) => {
		setError(undefined);
		setDraft(current => ({ ...current, ...patch }));
	};
	const [name, setName] = useDebouncedInput(draft.name, value => change({ name: value }));
	const [matchTitle, setMatchTitle] = useDebouncedInput(draft.matchTitle ?? "", value =>
		change({ matchTitle: value }),
	);
	const planOwner = item ? ownerKey(item) : ownerId;
	const isTaken = (candidate: MonthlyBudgetInput) => isBudgetTaken(budgets, candidate, planOwner, item?.id);
	// A tag or store plan without its target yet has nothing to collide with.
	const incomplete =
		(draft.source === "TAG" && !draft.tag) || (draft.source === "STORE" && !draft.storeName);
	const unavailable = !incomplete && isTaken(draft);
	const draftGroup = budgetGroupKey({
		...draft,
		amount: 0,
		name: draft.name.trim(),
		...(item ? { ownerId: item.ownerId, userId: item.userId } : {}),
	});
	// A new plan takes the owner of the rows it is compared with.
	const joinsGroup =
		!incomplete &&
		(item ? sameOwnerRows(budgets, item) : rowsOwnedBy(budgets, ownerId)).some(
			candidate =>
				candidate.id !== item?.id &&
				!isMonthlyAdjustment(candidate) &&
				budgetGroupKey(item ? candidate : { ...candidate, ownerId: undefined, userId: undefined }) ===
					draftGroup,
		);
	const sources = budgetSourceOrder.filter(
		source =>
			source !== "STATEMENTS" ||
			draft.source === "STATEMENTS" ||
			!isTaken({ ...draft, source: "STATEMENTS", tag: null }),
	);
	// Items of different owners cannot be combined, so new budgets only nest under the chosen owner's plans.
	const parentOptions = (
		item ? sameOwnerRows(writableRows(budgets), item) : rowsOwnedBy(budgets, ownerId)
	).filter(
		candidate =>
			!isMonthlyAdjustment(candidate) &&
			!budgetHierarchyError(budgets, { ...draft, parentBudgetId: candidate.id }, item?.id),
	);
	// Grouped plans are one choice; the member already chosen stands for its group.
	const parentChoices = groupBudgets(parentOptions).map(
		group => group.find(candidate => candidate.id === draft.parentBudgetId) ?? group[0]!,
	);
	return (
		<Dialog
			onOpenChange={open => {
				if (!open && !pending) onClose();
			}}
			open
		>
			<GlassDialogContent width={600}>
				<GlassDialogHeader
					closeDisabled={pending}
					icon={
						creating ? <LuWallet className="size-[18px]" /> : <LuPencil className="size-[18px]" />
					}
					title={creating ? "Novo orçamento padrão" : "Editar orçamento padrão"}
				/>
				<form
					className="flex min-h-0 min-w-0 flex-1 flex-col"
					noValidate
					onSubmit={event => {
						event.preventDefault();
						if (pending) return;
						const value = {
							...draft,
							amount: Number(new FormData(event.currentTarget).get("budget-amount-raw")),
							matchTitle: draft.source === "CUSTOM" ? matchTitle.trim() || null : null,
							name: name.trim(),
						};
						const problem =
							budgetDraftError(value) ??
							(isTaken(value)
								? "Já existe um ajuste desta categoria neste mês."
								: budgetHierarchyError(budgets, value, item?.id));
						setError(problem);
						if (!problem) onSave({ ...value, ...(creating && ownerId ? { ownerId } : {}) });
					}}
				>
					<DialogBody className="m-0 min-h-0 flex-1">
						<div className={cn(glassDialogBody, "gap-4")}>
							<BudgetFormError message={error} />
							{creating && (
								<CreateForField
									appearance="segmented"
									disabled={pending}
									kind="BUDGET"
									onValueChange={value => {
										setOwnerId(value);
										change({ parentBudgetId: null, storeName: null, tag: null });
									}}
									value={ownerId}
								/>
							)}
							<div className="grid gap-2">
								<Label htmlFor="budget-name">Nome</Label>
								<Input
									disabled={pending}
									id="budget-name"
									maxLength={100}
									name="budget-name"
									onChange={event => setName(event.currentTarget.value)}
									placeholder="Ex: Contas da casa"
									type="text"
									value={name}
								/>
							</div>
							<ChoiceGroup
								disabled={pending}
								label="Categoria de planejamento"
								layout="chips"
								onValueChange={source => change({ source, storeName: null, tag: null })}
								options={sources.map(source => ({ ...budgetSources[source], value: source }))}
								required
								value={draft.source}
							/>
							{sourceHints[draft.source] ? (
								<p className={cn(budgetHint, "-mt-1.5")}>{sourceHints[draft.source]}</p>
							) : null}
							{draft.source === "CUSTOM" && (
								<div className="grid gap-2">
									<Label htmlFor="budget-match-title">Título das transações</Label>
									<Input
										disabled={pending}
										id="budget-match-title"
										maxLength={100}
										name="budget-match-title"
										onChange={event => setMatchTitle(event.currentTarget.value)}
										placeholder="Ex: Academia"
										type="text"
										value={matchTitle}
									/>
									<p className={budgetHint}>
										Despesas e transferências cuja descrição contém este texto abatem o
										orçamento. Vazio: somente descrição igual ao nome.
									</p>
								</div>
							)}
							{draft.source === "TAG" && (
								<TagPicker
									appearance="flow"
									disabled={pending}
									isUnavailable={tag => isTaken({ ...draft, tag })}
									label="Etiqueta"
									onValueChange={([tag]) => change({ tag: tag ?? null })}
									ownerId={planOwner}
									required
									single
									value={draft.tag ? [draft.tag] : []}
								/>
							)}
							{draft.source === "STORE" && (
								<StorePicker
									appearance="flow"
									disabled={pending}
									onValueChange={storeName => change({ storeName: storeName || null })}
									required
									value={draft.storeName ?? ""}
								/>
							)}
							{joinsGroup ? (
								<p className={cn(budgetHint, "-mt-1.5")}>
									Será agrupado com os planejamentos desta categoria; os valores se somam.
								</p>
							) : null}
							<BudgetChipPicker
								disabled={pending}
								emptyMessage="Nenhum orçamento disponível."
								label="Dentro de outro orçamento"
								onValueChange={value =>
									change({ parentBudgetId: value === INDEPENDENT ? null : value })
								}
								options={[
									{ icon: LuLayers, label: "Independente", value: INDEPENDENT },
									...parentChoices
										.map(parent => ({
											label: ownerLabel(budgetLabel(parent), parent),
											value: parent.id,
										}))
										.toSorted((left, right) =>
											left.label.localeCompare(right.label, "pt-BR", {
												sensitivity: "base",
											}),
										),
								]}
								searchPlaceholder="Ex: Faturas"
								value={draft.parentBudgetId ?? INDEPENDENT}
							/>
							<p className={cn(budgetHint, "-mt-1.5")}>
								Valor incluído no orçamento principal. Somente excedentes aumentam o total.
							</p>
							<div className="grid items-start gap-x-3 gap-y-4 sm:grid-cols-2">
								<BudgetCurrencyField
									disabled={pending}
									onValueChange={value => change({ currency: value })}
									value={draft.currency}
								/>
								<BudgetAmountField
									currency={draft.currency}
									disabled={pending}
									onChange={amount => change({ amount })}
									value={draft.amount}
								/>
							</div>
							<div className="grid items-start gap-x-3 gap-y-4 sm:grid-cols-2">
								<DateField
									description="Vale para o mês da data escolhida."
									disabled={pending}
									id="budget-start"
									label="Início"
									name="budget-start"
									onValueChange={value => change({ startMonth: value.slice(0, 7) })}
									required
									value={draft.startMonth ? `${draft.startMonth}-01` : ""}
								/>
								<DateField
									description="Sem data final, repete a cada mês."
									disabled={pending}
									id="budget-end"
									label="Fim"
									min={draft.startMonth ? `${draft.startMonth}-01` : undefined}
									name="budget-end"
									onValueChange={value =>
										change({ endMonth: value ? value.slice(0, 7) : null })
									}
									value={draft.endMonth ? `${draft.endMonth}-01` : ""}
								/>
							</div>
							{unavailable ? (
								<p
									className="m-0 flex items-center gap-2 text-[13px] text-[#fcd34d]"
									role="alert"
								>
									<LuTriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
									Já existe um ajuste desta categoria neste mês.
								</p>
							) : null}
						</div>
					</DialogBody>
					<BudgetFormFooter
						blocked={unavailable || incomplete || !draft.startMonth}
						onDiscard={onClose}
						pending={pending}
					/>
				</form>
			</GlassDialogContent>
		</Dialog>
	);
}
