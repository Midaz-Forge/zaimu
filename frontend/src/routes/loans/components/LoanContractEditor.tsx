import { useQuery, useQueryClient } from "@tanstack/react-query";
import { shiftMonths } from "@zaimu/finance/financial-indicators";
import { resolveInstitutionCardRules } from "@zaimu/finance/institution-card-rules";
import {
	activeLoanVersion,
	contractedLoanTerms,
	editableLoanTerms,
	type LoanContractBook,
	loanContractStarted,
	loanContractSummary,
	type LoanContractTerms,
	outstandingLoanSchedule,
	remainingLoanTerms,
	validateLoanTerms,
} from "@zaimu/finance/loan-contract";
import { roundMoney } from "@zaimu/finance/money";
import { useState } from "react";
import { DebtPersonPicker } from "@/components/debts";
import {
	CreateForField,
	isReadOnly,
	type Ownable,
	ownerKey,
	rowsOwnedBy,
	sameOwnerRows,
	useOwnerLabel,
	writableRows,
} from "@/components/sharing";
import { StorePicker } from "@/components/stores";
import { TagPicker } from "@/components/tags";
import { OptionPicker } from "@/components/transactions/NewTransactionDialog/OptionPicker";
import { useAccountOptions } from "@/components/transactions/NewTransactionDialog/use-account-options";
import { Button } from "@/components/ui/Button";
import { CheckboxField } from "@/components/ui/CheckboxField";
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
import { FormFieldRow } from "@/components/ui/FormFieldRow";
import { FormSection } from "@/components/ui/FormSection";
import { MoneyField } from "@/components/ui/MoneyField";
import { PercentageField } from "@/components/ui/PercentageField";
import { Skeleton } from "@/components/ui/Skeleton";
import { TimeField } from "@/components/ui/TimeField";
import { CatSpinner } from "@/components/ui/ZaimuLoader";
import { useBankLoans } from "@/hooks/use-bank-sync";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { primaryCurrency } from "@/lib/account-assets";
import { ownerView } from "@/lib/api";
import { dataService } from "@/lib/dataService";
import { formatLocalDate, getLocalDateKey } from "@/lib/date";
import {
	compareFinancialAccountsByDisplayName,
	compareFinancialAccountsByOptionLabel,
	getFinancialAccountDisplayName,
} from "@/lib/financial-account";
import { loanContractService } from "@/lib/loan-contract-service";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { showToast } from "@/stores";
import { useAuthStore } from "@/stores/auth";
import { useCurrencyStore } from "@/stores/currency";
import { institutionsUsableBy, submittedLoanTerms, submittedNumber } from "./loan-contract-form";
import { formatCurrency } from "./loan-format";
import { payrollRecurrences } from "./loan-payroll";
import { LoanContractFields } from "./LoanContractFields";
import { LoanPaymentAccountSelect } from "./LoanPaymentAccountSelect";
import { useLoanPaymentAccounts } from "./use-loan-payment-accounts";
export function LoanContractEditor({
	book,
	initialTerms,
	onClose,
	payoffEstimate,
	restructure,
}: {
	book?: LoanContractBook;
	/** Prefills a new contract, e.g. from a compared offer. */
	initialTerms?: LoanContractTerms;
	onClose: () => void;
	/** Estimated payoff of the current contract; prefills the settlement and the new principal. */
	payoffEstimate?: number;
	restructure?: "RENEGOTIATE" | "PORTABILITY";
}) {
	const identity = useCacheIdentity();
	const client = useQueryClient();
	const currency = useCurrencyStore(s => s.currency);
	const bankLoans = useBankLoans();
	// Bank sync confirms some conditions (principal, installments, dates, rate); the rest stays editable.
	const bankSynced = !!book && (bankLoans.data ?? []).some(row => row.loanId === book.loanId);
	const openSchedule = book ? outstandingLoanSchedule(book) : [];
	// What was settled comes from the payments: the form states the whole contract and saving derives the remainder.
	const started = !!book && !restructure && loanContractStarted(book);
	const financedTotal = (charges: LoanContractTerms["charges"], code: string) =>
		roundMoney(
			charges.filter(row => row.financed).reduce((sum, row) => sum + row.amount, 0),
			code,
		);
	// Nothing left to schedule: the conditions are history and only the registration data can change.
	const settled = !!book && !restructure && !openSchedule.length;
	const [draft, setDraft] = useState<LoanContractTerms>(() =>
		book
			? restructure
				? {
						...structuredClone(activeLoanVersion(book).terms),
						// A restructure replaces the contract, so one-off charges were already settled.
						charges: activeLoanVersion(book).terms.charges.filter(row => row.recurring),
						firstDueDate: openSchedule[0]?.dueDate ?? getLocalDateKey(),
						graceMonths: 0,
						principalAmount:
							payoffEstimate ||
							roundMoney(
								openSchedule.reduce((sum, row) => sum + row.principal, 0),
								activeLoanVersion(book).terms.currency,
							),
						startDate: getLocalDateKey(),
						totalInstallments: Math.max(1, openSchedule.length),
					}
				: editableLoanTerms(book)
			: initialTerms
				? structuredClone(initialTerms)
				: {
						amortization: "PRICE",
						charges: [],
						currency,
						discount: "PRESENT_VALUE",
						firstDueDate: shiftMonths(getLocalDateKey(), 1),
						graceInterest: "PAY",
						graceMonths: 0,
						lateFinePercent: 0,
						lateMonthlyPercent: 0,
						principalAmount: 0,
						rate: { fixedPeriod: "MONTHLY", fixedRate: 0 },
						startDate: getLocalDateKey(),
						totalInstallments: 12,
					},
	);
	// A blank contract follows the currency detected after it opened, until it has a principal or a chosen one.
	const [currencyPinned, setCurrencyPinned] = useState(!!book || !!initialTerms);
	if (!currencyPinned && draft.currency !== currency) setDraft({ ...draft, currency });
	const changeTerms = (next: LoanContractTerms) => {
		if (next.currency !== draft.currency || next.principalAmount !== draft.principalAmount)
			setCurrencyPinned(true);
		// With payments or a synced bank principal, the total contracted stays fixed: embedded charges subtract.
		setDraft(
			book && !restructure && (bankSynced || started)
				? {
						...next,
						principalAmount: roundMoney(
							Math.max(
								0,
								draft.principalAmount +
									financedTotal(draft.charges, draft.currency) -
									financedTotal(next.charges, next.currency),
							),
							next.currency,
						),
					}
				: next,
		);
	};
	const [institutionId, setInstitutionId] = useState(book?.institutionId ?? "");
	const [ownerId, setOwnerId] = useState("");
	const [disbursementAccountId, setDisbursementAccountId] = useState("");
	// Store-financed purchase attributes are edited on an existing store credit, never created here.
	// Cashback, on the other hand, is chosen when creating any loan.
	const [cashbackAccountId, setCashbackAccountId] = useState("");
	const [cashbackRate, setCashbackRate] = useState("");
	// Payroll deduction (consignado): undefined = untouched, "" = none.
	// Person who owes the contract cost: undefined = untouched, "" = none.
	const [debtPersonChoice, setDebtPersonChoice] = useState<string | undefined>();
	const [deductCashbackChoice, setDeductCashbackChoice] = useState<boolean | undefined>();
	const [recurrenceChoice, setRecurrenceChoice] = useState<string | undefined>();
	// Linking posts the payments the salary already covered, by default.
	// New links backfill by default; an existing link only re-runs it on request (it is idempotent).
	const [backfillChoice, setBackfillChoice] = useState<boolean | undefined>();
	const [settlement, setSettlement] = useState(payoffEstimate ? String(payoffEstimate) : "");
	const [pending, setPending] = useState(false);
	const [error, setError] = useState("");
	const institutions = useQuery({
		enabled: !!identity,
		queryFn: () => dataService.financialInstitutions.getAll(),
		queryKey: ["identity", identity, "loan-institutions"],
	});
	const lenderInstitution = institutions.data?.find(row => row.id === institutionId);
	// A known lender dictates how its loans count interest and move due dates; the contract only asks when unknown.
	const lenderLoanRules = lenderInstitution
		? resolveInstitutionCardRules(lenderInstitution, lenderInstitution.cardRulesProfiles).loan
		: null;
	const effectiveDraft = lenderLoanRules ? { ...draft, ...lenderLoanRules } : draft;
	const payrollEnabled = !!identity && !restructure && !useAuthStore.getState().isGuestMode;
	const loans = useQuery({
		enabled: !!identity && !!book,
		queryFn: () => dataService.loans.getAll(),
		queryKey: queryKeys.loans.list(identity!),
	});
	const currentLoan = book ? loans.data?.find(row => row.id === book.loanId) : undefined;
	const currentDescription = currentLoan?.description ?? "";
	const currentStore = currentLoan?.storeName ?? "";
	// The store is the creditor of its own credit line, so there is no institution to ask for.
	const storeCredit = !!book && !restructure && !book.institutionId && !!currentStore;
	// Store credit has no payroll deduction; its payments are chosen per operation.
	const payrollDeductionEnabled = payrollEnabled && !storeCredit;
	// Edit mode: undefined = untouched, like the purchase fields below.
	const [descriptionChoice, setDescriptionChoice] = useState<string | undefined>();
	const [description, setDescription] = useDebouncedInput(
		descriptionChoice ?? currentDescription,
		setDescriptionChoice,
	);
	// undefined = untouched, "" = none.
	const [paymentAccountChoice, setPaymentAccountChoice] = useState<string | undefined>();
	// Every picker offers the records of whoever owns the loan; `""` is the signed-in user.
	const formOwnerId = book ? ownerKey(currentLoan) : ownerId;
	const recurrences = useQuery({
		enabled: payrollDeductionEnabled,
		queryFn: () => (formOwnerId ? ownerView.recurrences(formOwnerId) : dataService.recurrences.getAll()),
		queryKey: [...queryKeys.recurring.all(identity!), "owner", formOwnerId],
	});
	const transactions = useQuery({
		enabled: !!identity && !book,
		queryFn: () => (ownerId ? ownerView.transactions(ownerId) : dataService.transactions.getAll()),
		queryKey: [...queryKeys.loans.all(identity!), "available-disbursements", ownerId],
	});
	const changeOwner = (value: string) => {
		setOwnerId(value);
		if (!institutionsUsableBy(institutions.data ?? [], value).some(row => row.id === institutionId))
			setInstitutionId("");
		setDebtPersonChoice(undefined);
		setDeductCashbackChoice(undefined);
		setRecurrenceChoice(undefined);
		setBackfillChoice(undefined);
		setDisbursementAccountId("");
		setCashbackAccountId("");
		setPaymentAccountChoice(undefined);
	};
	const currentDebtPersonId = currentLoan?.debtPersonId ?? "";
	const debtPersonId = debtPersonChoice ?? currentDebtPersonId;
	const currentDeductCashbackFromDebt = currentLoan?.deductCashbackFromDebt ?? true;
	const deductCashbackFromDebt = deductCashbackChoice ?? currentDeductCashbackFromDebt;
	const hasCashback = book
		? currentLoan?.cashbackAmount != null
		: Boolean(cashbackAccountId && Number(cashbackRate) > 0);
	const currentTime = currentLoan?.time?.slice(0, 5) ?? "";
	const currentTags = currentLoan?.tags ?? [];
	// Edit mode: undefined = untouched, so the saved value shows until the person changes it.
	const [storeChoice, setStoreChoice] = useState<string | undefined>();
	const [timeChoice, setTimeChoice] = useState<string | undefined>();
	const [tagsChoice, setTagsChoice] = useState<string[] | undefined>();
	const shownStore = storeChoice ?? currentStore;
	const shownTime = timeChoice ?? currentTime;
	const shownTags = tagsChoice ?? currentTags;
	const paymentAccounts = useLoanPaymentAccounts(institutionId);
	const payers = book
		? sameOwnerRows(writableRows(paymentAccounts.rows), currentLoan)
		: rowsOwnedBy(paymentAccounts.rows, ownerId);
	const purchaseChanged = storeChoice !== undefined || timeChoice !== undefined || tagsChoice !== undefined;
	const currentRecurrenceId = currentLoan?.recurrenceId ?? "";
	const payrollOptions = payrollRecurrences(
		(recurrences.data ?? []).filter(
			row =>
				ownerKey(row) === formOwnerId &&
				(!isReadOnly(row as Ownable) || row.id === currentRecurrenceId),
		),
		draft.startDate,
		currentRecurrenceId,
	);
	// A choice that a later start date ruled out falls back to the saved link.
	const recurrenceId =
		recurrenceChoice === "" || payrollOptions.some(row => row.id === recurrenceChoice)
			? recurrenceChoice!
			: currentRecurrenceId;
	// Payroll deduction or payment account, never both: the deduction already debits the salary account.
	const paymentAccountId = recurrenceId
		? ""
		: (payers.find(row => row.id === (paymentAccountChoice ?? currentLoan?.paymentAccountId))?.id ?? "");
	const paymentAccountChanged =
		paymentAccountChoice !== undefined || !!(recurrenceId && currentLoan?.paymentAccountId);
	const linkChanged = recurrenceId !== currentRecurrenceId;
	const backfill = backfillChoice ?? linkChanged;
	const ownerLabel = useOwnerLabel();
	const accountOptions = useAccountOptions();
	const accounts = useQuery({
		enabled: !!identity && !book,
		queryFn: () => dataService.accounts.getAll(),
		queryKey: queryKeys.accounts.list(identity!),
	});
	return (
		<Dialog
			modal
			onOpenChange={open => {
				if (!open && !pending) onClose();
			}}
			open
		>
			<DialogContent className="flex flex-col sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>
						{restructure === "PORTABILITY"
							? "Portabilidade"
							: restructure
								? "Renegociar empréstimo"
								: book
									? "Editar contrato"
									: "Novo empréstimo"}
					</DialogTitle>
					<DialogDescription>
						Condições contratuais e instituição financeira. Histórico realizado permanece
						preservado.
					</DialogDescription>
				</DialogHeader>
				<form
					className="flex min-h-0 flex-1 flex-col gap-6"
					onSubmit={async event => {
						event.preventDefault();
						if (pending) return;
						setError("");
						try {
							let backfilled: number | undefined;
							const submitted = submittedLoanTerms(event.currentTarget, effectiveDraft);
							const terms =
								started && !settled ? remainingLoanTerms(book, submitted) : submitted;
							if (!settled) validateLoanTerms(terms);
							if (!institutionId && !storeCredit)
								throw new Error("Selecione instituição financeira");
							if (!institutionId && !shownStore.trim()) throw new Error("Informe a loja");
							// Read from the form: the last keystrokes may still be inside the debounce window.
							const typed = new FormData(event.currentTarget).get("loan-description");
							const submittedDescription = typed === null ? undefined : String(typed).trim();
							setPending(true);
							if (book && restructure)
								await loanContractService.restructure(book.loanId, {
									expectedRevision: book.revision,
									institutionId,
									kind: restructure,
									settlementAmount: submittedNumber(
										event.currentTarget,
										"loan-settlement",
										Number(settlement),
									),
									terms,
								});
							else if (book) {
								await loanContractService.update(book.loanId, {
									...(submittedDescription !== undefined &&
									submittedDescription !== currentDescription
										? { description: submittedDescription }
										: {}),
									expectedRevision: book.revision,
									institutionId: institutionId || null,
									...(storeCredit || !paymentAccountChanged
										? {}
										: { paymentAccountId: paymentAccountId || null }),
									...(settled ? {} : { terms }),
								});
								if (storeCredit && purchaseChanged)
									await loanContractService.setPurchase(book.loanId, {
										storeName: shownStore || null,
										tags: shownTags,
										time: shownTime || null,
									});
								if (
									payrollEnabled &&
									(debtPersonId !== currentDebtPersonId ||
										deductCashbackFromDebt !== currentDeductCashbackFromDebt)
								)
									await loanContractService.setDebtPerson(
										book.loanId,
										debtPersonId || null,
										debtPersonId && hasCashback ? deductCashbackFromDebt : undefined,
									);
								if (payrollDeductionEnabled && (linkChanged || (recurrenceId && backfill)))
									backfilled = (
										await loanContractService.setRecurrence(
											book.loanId,
											recurrenceId || null,
											backfill,
										)
									).backfilled;
							} else {
								const created = await loanContractService.create({
									...(submittedDescription ? { description: submittedDescription } : {}),
									disbursementAccountId:
										disbursementAccountId && !disbursementAccountId.startsWith("link:")
											? disbursementAccountId
											: undefined,
									disbursementTransactionId: disbursementAccountId.startsWith("link:")
										? disbursementAccountId.slice(5)
										: undefined,
									institutionId,
									...(payrollEnabled && debtPersonId
										? { debtPersonId, deductCashbackFromDebt }
										: {}),
									...(ownerId ? { ownerId } : {}),
									...(paymentAccountId ? { paymentAccountId } : {}),
									...(cashbackAccountId && Number(cashbackRate) > 0
										? { cashbackAccountId, cashbackRate: Number(cashbackRate) }
										: {}),
									terms,
								});
								if (payrollDeductionEnabled && recurrenceId)
									backfilled = (
										await loanContractService.setRecurrence(
											created.loanId,
											recurrenceId,
											backfill,
										)
									).backfilled;
							}
							// Store credit purchases are listed as transactions; that list must not hold the dialog open.
							void client.invalidateQueries({
								queryKey: queryKeys.transactions.all(identity!),
							});
							await client.invalidateQueries({ queryKey: queryKeys.loans.all(identity!) });
							await client.invalidateQueries({ queryKey: queryKeys.accounts.all(identity!) });
							await client.invalidateQueries({ queryKey: queryKeys.debts.all(identity!) });
							showToast(
								backfilled === undefined || !backfill
									? "Contrato salvo"
									: backfilled
										? `Contrato salvo; ${backfilled} ${backfilled === 1 ? "pagamento anterior lançado" : "pagamentos anteriores lançados"}`
										: "Contrato salvo; nenhum pagamento anterior a lançar",
								"positive",
							);
							onClose();
						} catch (error) {
							setError(error instanceof Error ? error.message : "Falha ao salvar contrato");
						} finally {
							setPending(false);
						}
					}}
				>
					<DialogBody>
						<div className="space-y-4">
							{!book && (
								<CreateForField
									disabled={pending}
									kind="LOAN"
									onValueChange={changeOwner}
									value={ownerId}
								/>
							)}
							<FormFieldRow>
								{institutions.isPending ? (
									<Skeleton className="h-20" />
								) : institutions.isError ? (
									<p role="alert">
										Falha ao carregar instituições.{" "}
										<Button
											onClick={() => void institutions.refetch()}
											type="button"
											variant="outline"
										>
											Tentar novamente
										</Button>
									</p>
								) : (
									<CustomSelect
										label="Instituição financeira"
										onValueChange={setInstitutionId}
										options={[
											...(storeCredit
												? [
														{
															label: "Crédito da própria loja",
															special: true,
															value: "",
														},
													]
												: []),
											...institutionsUsableBy(institutions.data ?? [], formOwnerId).map(
												row => ({ label: row.name, value: row.id }),
											),
										]}
										placeholder="Ex: Banco do Brasil"
										required={!storeCredit}
										searchable
										value={institutionId}
									/>
								)}
								{!book &&
									(accounts.isPending ? (
										<Skeleton className="h-20" />
									) : (
										<CustomSelect
											label="Recebimento"
											onValueChange={setDisbursementAccountId}
											options={[
												{ label: "Não registrar", special: true, value: "" },
												...rowsOwnedBy(accounts.data ?? [], ownerId)
													.filter(
														row =>
															["CASH", "CHECKING"].includes(row.type) &&
															(primaryCurrency(row) ?? "BRL") ===
																draft.currency,
													)
													.toSorted(compareFinancialAccountsByDisplayName)
													.map(row => ({
														label: ownerLabel(
															getFinancialAccountDisplayName(row),
															row,
														),
														value: row.id,
													})),
												...rowsOwnedBy(transactions.data ?? [], ownerId)
													.filter(
														row =>
															row.type === "INCOME" &&
															(row.currency ?? "BRL") === draft.currency &&
															row.amount === draft.principalAmount,
													)
													.map(row => ({
														label: `Vincular recebimento de ${formatLocalDate(row.date)} - ${row.description ?? "Recebimento"}`,
														value: `link:${row.id}`,
													})),
											]}
											placeholder="Ex: Conta corrente"
											searchable
											value={disbursementAccountId}
										/>
									))}
							</FormFieldRow>
							{!restructure &&
								(book && loans.isPending ? (
									<Skeleton className="h-20" />
								) : (
									<FormField
										autoComplete="off"
										id="loan-description"
										label="Descrição"
										maxLength={500}
										name="loan-description"
										onChange={event => setDescription(event.currentTarget.value)}
										placeholder="Ex: Reforma da casa"
										type="text"
										value={description}
									/>
								))}
							{payrollDeductionEnabled &&
								!paymentAccountId &&
								(recurrences.isPending ||
								paymentAccounts.isPending ||
								(!!book && loans.isPending) ? (
									<Skeleton className="h-20" />
								) : (
									<div className="space-y-1">
										<CustomSelect
											label="Desconto em folha (recorrência de entrada)"
											onValueChange={setRecurrenceChoice}
											options={[
												{
													label: "Sem desconto automático",
													special: true,
													value: "",
												},
												...payrollOptions.map(row => ({
													label: `${row.name} - ${formatCurrency(row.amount, row.currency ?? "BRL")}`,
													value: row.id,
												})),
											]}
											placeholder="Ex: Salário"
											searchable
											value={recurrenceId}
										/>
										{recurrenceId && (
											<CheckboxField
												checkboxProps={{
													checked: backfill,
													id: "loan-backfill",
													onCheckedChange: checked =>
														setBackfillChoice(checked === true),
												}}
											>
												{linkChanged
													? "Lançar pagamentos anteriores (uma parcela por entrada passada)"
													: "Lançar pagamentos anteriores pendentes"}
											</CheckboxField>
										)}
										<p className="text-muted-foreground text-xs">
											A cada entrada da recorrência, a próxima parcela é paga na conta
											que a recebe.
										</p>
									</div>
								))}
							{!restructure &&
								!storeCredit &&
								!recurrenceId &&
								(book && loans.isPending ? (
									<Skeleton className="h-20" />
								) : (
									<LoanPaymentAccountSelect
										accounts={paymentAccounts}
										description="Já vem preenchida ao pagar ou antecipar parcelas."
										onValueChange={setPaymentAccountChoice}
										rows={payers}
										value={paymentAccountId}
									/>
								))}
							{payrollEnabled &&
								(book && loans.isPending ? (
									<Skeleton className="h-16" />
								) : (
									<div className="space-y-1">
										<DebtPersonPicker
											label="Dívida de (pessoa que paga este empréstimo)"
											noneLabel="Sem vínculo com dívidas"
											onValueChange={setDebtPersonChoice}
											ownerId={formOwnerId || undefined}
											value={debtPersonId}
										/>
										{debtPersonId && hasCashback ? (
											<CheckboxField
												checkboxProps={{
													checked: !deductCashbackFromDebt,
													id: "loan-deduct-cashback",
													onCheckedChange: checked =>
														setDeductCashbackChoice(checked !== true),
												}}
											>
												Desconsiderar cashback
											</CheckboxField>
										) : null}
										<p className="text-muted-foreground text-xs">
											O total do contrato, com juros, vira dívida da pessoa e acompanha
											antecipações e quitações automaticamente.
										</p>
									</div>
								))}
							{!restructure &&
								!useAuthStore.getState().isGuestMode &&
								(!book || storeCredit) && (
									<FormSection
										summary={
											book
												? shownStore || "Loja, horário e tags"
												: cashbackAccountId && Number(cashbackRate) > 0
													? `${Number(cashbackRate)}% de cashback`
													: "Conta e taxa de cashback"
										}
										title={book ? "Compra financiada (opcional)" : "Cashback (opcional)"}
									>
										{book && (
											<>
												<StorePicker
													onValueChange={name => setStoreChoice(name)}
													value={shownStore}
												/>
												<FormFieldRow>
													<TimeField
														id="loan-time"
														label="Horário"
														onValueChange={setTimeChoice}
														value={shownTime}
													/>
													<TagPicker
														onValueChange={setTagsChoice}
														ownerId={formOwnerId}
														value={shownTags}
													/>
												</FormFieldRow>
											</>
										)}
										{!book && (
											<FormFieldRow className="max-sm:grid-cols-1">
												<OptionPicker
													id="loan-cashback-account"
													label="Conta de cashback"
													loading={accounts.isPending}
													onValueChange={setCashbackAccountId}
													options={[
														{
															avatar: { dashed: true, initial: "–" },
															label: "Sem cashback",
															special: true,
															value: "",
														},
														...rowsOwnedBy(accounts.data ?? [], ownerId)
															.filter(
																row =>
																	row.type === "REWARDS" &&
																	row.rewardsAccount?.kind === "CASHBACK",
															)
															.toSorted(compareFinancialAccountsByOptionLabel)
															.map(accountOptions.account),
													]}
													placeholder="Sem cashback"
													searchable
													value={cashbackAccountId}
												/>
												<PercentageField
													id="loan-cashback-rate"
													label="Cashback"
													onValueChange={setCashbackRate}
													placeholder="6,00%"
													value={cashbackRate}
												/>
											</FormFieldRow>
										)}
										<p className="text-muted-foreground text-xs">
											{book
												? "O cashback é definido na contratação e não pode ser alterado."
												: "O cashback é calculado sobre o total das parcelas e não muda se você quitar por menos. Com dívida vinculada, marque Desconsiderar cashback para não abater o valor devido."}
										</p>
									</FormSection>
								)}
							{restructure && (
								<MoneyField
									currencyCode={draft.currency}
									id="loan-settlement"
									label="Valor de liquidação confirmado pela instituição"
									onValueChange={setSettlement}
									required
									value={settlement}
								/>
							)}
							{settled ? (
								<div className="bg-muted/30 space-y-1 rounded-xl border p-4">
									<p className="font-medium">
										{formatCurrency(
											contractedLoanTerms(book).principalAmount,
											draft.currency,
										)}{" "}
										em {loanContractSummary(book).totalInstallments} parcelas (
										{draft.amortization})
									</p>
									<p className="text-muted-foreground text-xs">
										Empréstimo quitado: as condições contratadas fazem parte do histórico.
										Para corrigi-las, exclua o último pagamento.
									</p>
								</div>
							) : (
								<>
									{bankSynced && (
										<p className="text-muted-foreground text-xs">
											Campos confirmados pela sincronização bancária não podem ser
											editados.
										</p>
									)}
									{started && (
										<p className="text-muted-foreground text-xs">
											Condições do contrato original. As parcelas restantes são
											calculadas a partir dos pagamentos.
										</p>
									)}
									<LoanContractFields
										hideCounting={!!lenderLoanRules}
										locks={
											bankSynced
												? {
														amortization: true,
														currency: true,
														firstDueDate: true,
														installments: true,
														manualSchedule: true,
														principal: true,
														rate: true,
														startDate: true,
													}
												: started
													? { principal: true, startDate: true }
													: undefined
										}
										onChange={changeTerms}
										value={effectiveDraft}
									/>
								</>
							)}
							{pending && (
								<p className="flex items-center gap-2" role="status">
									<CatSpinner size={20} />
									Salvando contrato...
								</p>
							)}
						</div>
					</DialogBody>
					{error && (
						<p
							className="border-destructive/40 bg-destructive/10 text-destructive mx-6 rounded-xl border px-4 py-3 text-sm font-medium"
							role="alert"
						>
							{error}
						</p>
					)}
					<DialogFooter>
						<Button disabled={pending} onClick={onClose} type="button" variant="outline">
							Descartar
						</Button>
						<Button
							disabled={pending || institutions.isPending || institutions.isError}
							type="submit"
						>
							Salvar
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
