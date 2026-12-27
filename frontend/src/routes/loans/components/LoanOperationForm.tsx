import { useQuery } from "@tanstack/react-query";
import {
	activeLoanVersion,
	type LoanContractBook,
	type LoanSimulation,
	type LoanSimulationInput,
	outstandingLoanSchedule,
} from "@zaimu/finance/loan-contract";
import { useRef, useState } from "react";
import { LuCalculator, LuCheck } from "react-icons/lu";
import { sameOwnerRows, writableRows } from "@/components/sharing";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { DateField } from "@/components/ui/DateField";
import { FormFieldRow } from "@/components/ui/FormFieldRow";
import { MoneyField } from "@/components/ui/MoneyField";
import { Skeleton } from "@/components/ui/Skeleton";
import { TimeField } from "@/components/ui/TimeField";
import { CatSpinner } from "@/components/ui/ZaimuLoader";
import { primaryCurrency } from "@/lib/account-assets";
import { dataService } from "@/lib/dataService";
import { getCurrentLocalTime, getLocalDateKey } from "@/lib/date";
import { loanContractService, loanIndicatorContext, loanReference } from "@/lib/loan-contract-service";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { showToast } from "@/stores";
import { InstallmentCountField } from "./InstallmentCountField";
import { submittedNumber } from "./loan-contract-form";
import { loanEstimate, needsAccountDebit } from "./loan-estimate";
import { formatCurrency } from "./loan-format";
import { LoanPaymentAccountSelect } from "./LoanPaymentAccountSelect";
import { useLoanPaymentAccounts } from "./use-loan-payment-accounts";
type Operation = "FRONT" | "BACK";
const reveal = (node: HTMLElement | null) => node?.scrollIntoView({ block: "center" });

export function LoanOperationForm({
	book,
	onChanged,
	initial,
	owner,
}: {
	book: LoanContractBook;
	/** The loan's ownership, to offer only accounts of the same owner. */
	owner?: object;
	onChanged: () => Promise<void>;
	initial?: { input: LoanSimulationInput; accountId: string };
}) {
	const identity = useCacheIdentity();
	const formRef = useRef<HTMLFormElement>(null);
	const { terms } = activeLoanVersion(book);
	const rows = outstandingLoanSchedule(book);
	const [mode, setMode] = useState<Operation>(initial?.input.mode === "BACK" ? "BACK" : "FRONT");
	const [date, setDate] = useState(initial?.input.date ?? getLocalDateKey());
	const [time, setTime] = useState(getCurrentLocalTime);
	// Advancing every remaining installment is the payoff.
	const [count, setCount] = useState(
		String(
			initial?.input.mode === "PAYOFF"
				? rows.length
				: Math.min(initial?.input.count ?? 1, Math.max(1, rows.length)),
		),
	);
	const [quote, setQuote] = useState("");
	const [accountChoice, setAccountChoice] = useState(initial?.accountId);
	const [actual, setActual] = useState("");
	const [preview, setPreview] = useState<LoanSimulation | null>(null);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState("");
	const accounts = useLoanPaymentAccounts(book.institutionId);
	const payers = sameOwnerRows(writableRows(accounts.rows), owner);
	const loans = useQuery({
		enabled: !!identity,
		queryFn: () => dataService.loans.getAll(),
		queryKey: queryKeys.loans.list(identity!),
	});
	const assigned = loans.data?.find(row => row.id === book.loanId)?.paymentAccountId;
	// An account the lender's rule excludes is never preselected.
	const account = payers.find(row => row.id === (accountChoice ?? assigned));
	const accountId = account?.id ?? "";
	// Only indexed rates depend on market data; fixed rates are estimated right away.
	const indexed = !!terms.rate.indicator;
	const indicators = useQuery({
		enabled: !!identity && indexed,
		queryFn: loanIndicatorContext,
		queryKey: queryKeys.loans.indicators(identity!),
	});
	const invalidate = () => setPreview(null);
	const blocked = pending || accounts.isPending || accounts.isError || loans.isPending || !rows.length;
	const run = async (execute = false) => {
		if (!formRef.current || pending) return;
		setError("");
		try {
			const form = formRef.current;
			const quantity = submittedNumber(form, "operation-count", Number(count));
			if (!Number.isInteger(quantity) || quantity < 1 || quantity > rows.length)
				throw new Error(
					rows.length === 1 ? "Resta apenas 1 parcela" : `Informe de 1 a ${rows.length} parcelas`,
				);
			const quoted = submittedNumber(form, "operation-quote", Number(quote));
			const booking = {
				accountAmount:
					actual !== "" ? submittedNumber(form, "operation-actual", Number(actual)) : null,
				accountId: accountId || null,
				id: crypto.randomUUID(),
				time: time || null,
			};
			if (accountId && primaryCurrency(account) !== terms.currency && booking.accountAmount === null)
				throw new Error("Informe débito efetivo na moeda da conta");
			setPending(true);
			const simulate = () =>
				loanContractService.simulate(book.loanId, {
					count: quantity,
					date,
					mode: quantity === rows.length ? "PAYOFF" : mode,
					// Without the creditor's value the calculated one is what gets booked.
					quotedAmount: quoted > 0 ? quoted : undefined,
				});
			if (execute) {
				const simulation = preview ?? (await simulate());
				// Shown first: only a second, explicit press books a payment that forgives debt.
				if (simulation.quoteShortfall && !preview) return setPreview(simulation);
				await loanContractService.execute(book.loanId, simulation, {
					...booking,
					acceptShortfall: !!simulation.quoteShortfall,
				});
				setPreview(null);
				await onChanged();
				showToast("Antecipação registrada", "positive");
			} else setPreview(await simulate());
		} catch (error) {
			setError(
				error instanceof Error && !/https?:|Request failed/i.test(error.message)
					? error.message
					: "Não foi possível concluir. Atualize o contrato antes de tentar novamente.",
			);
		} finally {
			setPending(false);
		}
	};
	return (
		<form
			className="space-y-4"
			onSubmit={event => {
				event.preventDefault();
				void run();
			}}
			ref={formRef}
		>
			<FormFieldRow>
				<CustomSelect
					label="Pagar ou antecipar"
					onValueChange={v => {
						setMode(v as Operation);
						invalidate();
					}}
					options={[
						{ label: "Primeiras parcelas", value: "FRONT" },
						{ label: "Últimas parcelas", value: "BACK" },
					]}
					placeholder="Ex: Primeiras parcelas"
					value={mode}
				/>
				<DateField
					id="operation-date"
					label="Data"
					name="operation-date"
					onValueChange={v => {
						setDate(v);
						invalidate();
					}}
					required
					value={date}
				/>
				<TimeField
					id="operation-time"
					label="Horário"
					name="time"
					onValueChange={setTime}
					value={time}
				/>
			</FormFieldRow>
			<InstallmentCountField
				description={
					indexed && indicators.isPending
						? "Calculando valor previsto..."
						: loanEstimate(
								book,
								{ count: Number(count), date, mode },
								indicators.data && loanReference(indicators.data),
							)
				}
				id="operation-count"
				onValueChange={v => {
					setCount(v);
					invalidate();
				}}
				remaining={rows.length}
				value={count}
			/>
			<MoneyField
				currencyCode={terms.currency}
				id="operation-quote"
				label="Valor real"
				onValueChange={v => {
					setQuote(v);
					invalidate();
				}}
				value={quote}
			/>
			{loans.isPending ? (
				<Skeleton className="h-20" />
			) : (
				<LoanPaymentAccountSelect
					accounts={accounts}
					onValueChange={v => {
						setAccountChoice(v);
						setActual("");
					}}
					rows={payers}
					value={accountId}
				/>
			)}
			{account && needsAccountDebit(primaryCurrency(account), terms.currency) && (
				<MoneyField
					currencyCode={primaryCurrency(account) ?? "BRL"}
					id="operation-actual"
					label="Débito efetivo na conta"
					onValueChange={setActual}
					required
					value={actual}
				/>
			)}
			{preview && !preview.quoteShortfall && (
				<div className="bg-muted/30 space-y-2 rounded-xl border p-4">
					<p>
						Desembolso: <strong>{formatCurrency(preview.amount, terms.currency)}</strong>
					</p>
					<p>Economia contratual: {formatCurrency(preview.interestSaved, terms.currency)}</p>
					<p>Saldo previsto após operação: {formatCurrency(preview.afterTotal, terms.currency)}</p>
					<p>Último vencimento: {preview.afterMaturity}</p>
					<p className="text-muted-foreground text-xs">
						Estimativa contratual. Informe o valor real se o credor cobrar outro. Planejador
						compara impacto nos saldos e rendimentos.
					</p>
				</div>
			)}
			{!!preview?.quoteShortfall && (
				<div
					className="border-destructive/40 bg-destructive/10 text-destructive space-y-1 rounded-xl border px-4 py-3 text-sm"
					ref={reveal}
					role="alert"
				>
					<p className="font-medium">Confira o valor real</p>
					<p>
						{formatCurrency(preview.amount, terms.currency)} está{" "}
						{formatCurrency(preview.quoteShortfall, terms.currency)} abaixo do que{" "}
						{preview.allocations.length === 1
							? "esta parcela vale"
							: `estas ${preview.allocations.length} parcelas valem`}{" "}
						hoje. Se confirmar, a diferença será registrada como desconto do credor e{" "}
						{preview.allocations.length === 1 ? "ela ficará quitada" : "elas ficarão quitadas"}.
					</p>
				</div>
			)}
			{error && (
				<p className="text-destructive" role="alert">
					{error}
				</p>
			)}
			{pending && (
				<p className="flex items-center gap-2" role="status">
					<CatSpinner size={20} />
					Processando operação...
				</p>
			)}
			<ActionGroup>
				<Button disabled={blocked} type="submit" variant="outline">
					<LuCalculator />
					Simular
				</Button>
				<Button
					disabled={blocked}
					onClick={() => void run(true)}
					type="button"
					variant={preview?.quoteShortfall ? "destructive" : undefined}
				>
					<LuCheck />
					{preview?.quoteShortfall ? "Confirmar desconto" : "Registrar antecipação"}
				</Button>
			</ActionGroup>
		</form>
	);
}
