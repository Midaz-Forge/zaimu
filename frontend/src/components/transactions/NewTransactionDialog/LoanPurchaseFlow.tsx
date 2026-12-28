import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { shiftMonths } from "@zaimu/finance/financial-indicators";
import { type LoanContractTerms, validateLoanTerms } from "@zaimu/finance/loan-contract";
import { roundMoney } from "@zaimu/finance/money";
import { useState } from "react";
import { LuHandCoins } from "react-icons/lu";
import { DebtPersonPicker } from "@/components/debts";
import { rowsOwnedBy } from "@/components/sharing";
import { StorePicker, useStoreTags } from "@/components/stores";
import { TagPicker } from "@/components/tags";
import { FormField } from "@/components/ui/FormField";
import { PercentageField } from "@/components/ui/PercentageField";
import { TimeField } from "@/components/ui/TimeField";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { dataService } from "@/lib/dataService";
import { getCurrentLocalTime, getLocalDateKey } from "@/lib/date";
import { compareFinancialAccountsByOptionLabel } from "@/lib/financial-account";
import { loanContractService } from "@/lib/loan-contract-service";
import { loanPaymentAccounts } from "@/lib/loan-payment-accounts";
import { invalidateCacheOperation, queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { toast } from "@/lib/toast";
import { useCurrencyStore } from "@/stores/currency";
import { formatAmount } from "./amount-format";
import { AmountBox } from "./AmountBox";
import { CurrencyMenu } from "./CurrencyMenu";
import { DateTile } from "./DateTile";
import { flowHint, FlowLayout, useFlowSteps } from "./FlowLayout";
import { FlowSummary } from "./FlowSummary";
import { InstallmentStepper } from "./InstallmentStepper";
import { OptionPicker } from "./OptionPicker";
import { ToggleTile } from "./ToggleTile";
import { useAccountOptions } from "./use-account-options";

/**
 * Purchase financed by a store's own credit line (e.g. Shopee SParcelado). It is stored as a loan whose total is
 * the sum of the installments; interest and CET do not matter, only the final value and the installment count.
 */
export function LoanPurchaseFlow({
	onDiscard,
	onSaved,
}: {
	onDiscard: () => void;
	onSaved: (title: string, summary: string) => void;
}) {
	const identity = useCacheIdentity();
	const queryClient = useQueryClient();
	const flow = useFlowSteps();
	const accountOptions = useAccountOptions();
	const defaultCurrency = useCurrencyStore(state => state.currency);
	const accountsQuery = useQuery({
		enabled: identity !== null,
		queryFn: () => dataService.accounts.getAll(),
		queryKey: queryKeys.accounts.list(identity!),
	});
	const [amount, setAmount] = useState("");
	const [currency, setCurrency] = useState<string | null>(null);
	const [installments, setInstallments] = useState(1);
	const [date, setDate] = useState(getLocalDateKey);
	const [firstDueDate, setFirstDueDate] = useState<string | null>(null);
	const [time, setTime] = useState(getCurrentLocalTime);
	const [description, setDescription] = useDebouncedInput("", () => undefined);
	const [storeName, setStoreName] = useState("");
	const [tags, setTags] = useState<string[]>([]);
	const withStoreTags = useStoreTags();
	const [cashbackAccountId, setCashbackAccountId] = useState("");
	const [cashbackRate, setCashbackRate] = useState("");
	const [paymentAccountId, setPaymentAccountId] = useState("");
	const [isDebt, setIsDebt] = useState(false);
	const [debtPersonId, setDebtPersonId] = useState("");
	const [tried, setTried] = useState(false);

	const currencyCode = currency ?? defaultCurrency;
	const total = Number(amount || 0);
	// Unless the person picks one, the first installment is due a month after the purchase.
	const dueDate = firstDueDate ?? shiftMonths(date, 1);
	const rate = Number(cashbackRate || 0);
	const cashbackAccounts = (accountsQuery.data ?? [])
		.filter(row => row.type === "REWARDS" && row.rewardsAccount?.kind === "CASHBACK")
		.toSorted(compareFinancialAccountsByOptionLabel);
	// The store is the creditor, so no institution rule narrows the paying account.
	const payers = loanPaymentAccounts(rowsOwnedBy(accountsQuery.data ?? [], ""), null, null).toSorted(
		compareFinancialAccountsByOptionLabel,
	);
	const cashbackPending = Boolean(cashbackAccountId) !== rate > 0;

	const requirements: [string, boolean][] = [
		["loja", storeName.trim() !== ""],
		["valor", total > 0],
		...(cashbackPending ? ([["cashback", false]] as [string, boolean][]) : []),
		...(isDebt && !debtPersonId ? ([["pessoa da dívida", false]] as [string, boolean][]) : []),
	];
	const missing = requirements.filter(([, ok]) => !ok).map(([name]) => name);
	const canSave = missing.length === 0;
	const baseReady = storeName.trim() !== "" && total > 0;
	const summary = baseReady
		? `${storeName.trim()} · ${formatAmount(amount, currencyCode)} em ${installments}x`
		: "Obrigatórios ainda não preenchidos";
	const steps = [
		{ done: baseReady, label: "Compra", required: true },
		{
			done: Boolean(
				description.trim() || tags.length || cashbackAccountId || paymentAccountId || isDebt,
			),
			label: "Detalhes",
			required: false,
		},
	];

	const save = useMutation({
		mutationFn: async () => {
			const terms: LoanContractTerms = {
				amortization: "PRICE",
				charges: [],
				currency: currencyCode,
				discount: "PRESENT_VALUE",
				firstDueDate: dueDate,
				graceInterest: "PAY",
				graceMonths: 0,
				lateFinePercent: 0,
				lateMonthlyPercent: 0,
				principalAmount: roundMoney(total, currencyCode),
				rate: { fixedPeriod: "MONTHLY", fixedRate: 0 },
				startDate: date,
				totalInstallments: installments,
			};
			validateLoanTerms(terms);
			await loanContractService.create({
				...(cashbackAccountId && rate > 0 ? { cashbackAccountId, cashbackRate: rate } : {}),
				...(isDebt && debtPersonId ? { debtPersonId } : {}),
				...(description.trim() ? { description: description.trim() } : {}),
				...(paymentAccountId ? { paymentAccountId } : {}),
				storeName: storeName.trim(),
				...(tags.length ? { tags } : {}),
				terms,
				...(time ? { time } : {}),
			});
		},
		onError: error => {
			toast.error(error.message || "Não foi possível salvar a compra.", {
				action: { label: "Tentar novamente", onClick: () => save.mutate() },
			});
		},
		onSuccess: async () => {
			await invalidateCacheOperation(queryClient, identity!, "loan");
			onSaved("Compra salva", summary);
		},
	});

	const submit = () => {
		if (save.isPending) return;
		if (!canSave) {
			setTried(true);
			flow.go(baseReady ? 2 : 1);
			return;
		}
		save.mutate();
	};
	const required = (ok: boolean, message = "Obrigatório") => (tried && !ok ? message : null);
	const installmentNote =
		installments === 1
			? "Sem parcelamento"
			: total > 0
				? `${installments}x de ${formatAmount(String(roundMoney(total / installments, currencyCode)), currencyCode)}`
				: `${installments} parcelas`;

	const stepOne = (
		<>
			<StorePicker
				appearance="flow"
				error={required(storeName.trim() !== "", "Informe a loja")}
				onValueChange={(name, storeTags) => {
					setStoreName(name);
					setTags(withStoreTags(tags, storeTags));
				}}
				required
				value={storeName}
			/>
			<AmountBox
				assetCode={currencyCode}
				currency={
					<CurrencyMenu
						allowCrypto={false}
						label="Moeda do empréstimo"
						onValueChange={setCurrency}
						value={currencyCode}
					/>
				}
				error={required(total > 0, "Informe o total das parcelas")}
				id="loan-purchase-amount"
				label="Total das parcelas"
				onValueChange={value => {
					setAmount(value);
					if (value && currency === null) setCurrency(currencyCode);
				}}
				value={amount}
			/>
			<div className="grid min-w-0 grid-cols-2 gap-2.5">
				<InstallmentStepper
					note={installmentNote}
					onValueChange={setInstallments}
					value={installments}
				/>
				<DateTile
					id="loan-purchase-date"
					label="Data da compra"
					onValueChange={setDate}
					value={date}
				/>
			</div>
			<DateTile
				id="loan-purchase-first-due"
				label="Primeiro vencimento"
				onValueChange={setFirstDueDate}
				value={dueDate}
			/>
		</>
	);

	const stepTwo = (
		<>
			<FlowSummary ready={baseReady} text={summary} />
			<FormField
				autoComplete="off"
				id="loan-purchase-description"
				label="Descrição"
				name="loan-purchase-description"
				onChange={event => setDescription(event.currentTarget.value)}
				placeholder="Ex: Fone de ouvido"
				type="text"
				value={description}
			/>
			<TimeField
				id="loan-purchase-time"
				label="Horário"
				name="loan-purchase-time"
				onValueChange={setTime}
				placeholder="14:30"
				value={time}
			/>
			<TagPicker
				aiContext={{ currency: currencyCode, description, merchant: storeName }}
				appearance="flow"
				onValueChange={setTags}
				value={tags}
			/>
			<OptionPicker
				id="loan-purchase-payment-account"
				label="Conta de pagamento das parcelas"
				loading={accountsQuery.isPending}
				onValueChange={setPaymentAccountId}
				options={[
					{
						avatar: { dashed: true, initial: "–" },
						label: "Sem conta específica",
						special: true,
						value: "",
					},
					...payers.map(accountOptions.account),
				]}
				placeholder="Sem conta específica"
				searchable
				value={paymentAccountId}
			/>
			<div className="grid min-w-0 gap-2.5 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
				<OptionPicker
					error={required(!cashbackPending, "Informe conta e taxa")}
					id="loan-purchase-cashback-account"
					label="Conta de cashback"
					loading={accountsQuery.isPending}
					onValueChange={setCashbackAccountId}
					options={[
						{
							avatar: { dashed: true, initial: "–" },
							label: "Sem cashback",
							special: true,
							value: "",
						},
						...cashbackAccounts.map(accountOptions.account),
					]}
					placeholder="Sem cashback"
					searchable
					value={cashbackAccountId}
				/>
				<PercentageField
					id="loan-purchase-cashback-rate"
					label="Cashback"
					onValueChange={setCashbackRate}
					placeholder="6,00%"
					value={cashbackRate}
				/>
			</div>
			<p className="text-xs text-[#a3a3b4]">
				O cashback é calculado sobre o total das parcelas e não muda se você quitar por menos.
			</p>
			<ToggleTile
				checked={isDebt}
				color="#ff6b81"
				description="Outra pessoa deve o valor desta compra"
				icon={LuHandCoins}
				label="É de uma dívida"
				onCheckedChange={setIsDebt}
			/>
			{isDebt ? (
				<div
					className="grid gap-2 rounded-2xl border border-white/7 bg-white/2 p-3"
					style={{ animation: "zcFade .3s ease" }}
				>
					<DebtPersonPicker
						label="Pessoa que deve esta compra"
						onValueChange={setDebtPersonId}
						required
						value={debtPersonId}
					/>
					{tried && !debtPersonId ? (
						<p className="text-destructive text-xs" role="alert">
							Selecione a pessoa da dívida
						</p>
					) : null}
					<p className="text-xs text-[#a3a3b4]">
						A pessoa deve o total das parcelas, menos o cashback em dinheiro. Se você antecipar
						com desconto, a dívida diminui junto.
					</p>
				</div>
			) : null}
		</>
	);

	return (
		<FlowLayout
			canSave={canSave}
			flow={flow}
			hint={flowHint(missing, flow.step, steps.length)}
			nextLabels={["Mais detalhes"]}
			onDiscard={onDiscard}
			onSubmit={submit}
			pending={save.isPending}
			saveLabel="Salvar compra"
			steps={steps}
		>
			{flow.step === 1 ? stepOne : stepTwo}
		</FlowLayout>
	);
}
