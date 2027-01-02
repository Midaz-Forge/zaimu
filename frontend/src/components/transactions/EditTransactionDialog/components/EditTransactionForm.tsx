import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { decimalToUnits } from "@zaimu/finance/asset-amount";
import { isCryptoAsset } from "@zaimu/finance/money";
import { useEffect, useMemo, useRef, useState } from "react";
import { LuCheck, LuPencil } from "react-icons/lu";
import { PurchaseCashbackSection } from "@/components/cashback";
import { CurrencySelect } from "@/components/currency";
import { DebtSplitEditor } from "@/components/debts";
import { RecurrenceLinkField } from "@/components/recurrences";
import { ownerKey, useOwnerLabel, writableRows } from "@/components/sharing";
import { useOwnerName } from "@/components/sharing/use-owner-name";
import { Button } from "@/components/ui/Button";
import { CheckboxField } from "@/components/ui/CheckboxField";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Dialog, DialogBody } from "@/components/ui/Dialog";
import {
	glassDialogBody,
	GlassDialogContent,
	GlassDialogFooter,
	GlassDialogHeader,
} from "@/components/ui/GlassDialog";
import { MoneyField } from "@/components/ui/MoneyField";
import { NumericField } from "@/components/ui/NumericField";
import { CatSpinner } from "@/components/ui/ZaimuLoader";
import { useAcceptedContacts } from "@/hooks/use-contacts";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { useLoanDisbursementIds } from "@/hooks/use-loan-disbursement-ids";
import {
	type DebtSplitInput,
	type FinancialAccount,
	type FinancialFee,
	getPointsRedemptionsByTransactionByTransactionId,
	getRewardsPrograms,
	type Transaction,
} from "@/lib/api";
import {
	accountIdOf,
	contactIdOf,
	contactSearchKeywords,
	contactSideValue,
	ownTransferSide,
	splitTransferSides,
	transferWithPerson,
} from "@/lib/contact-side";
import { getCreditCardDisplayName } from "@/lib/credit-card";
import { dataService } from "@/lib/dataService";
import { formatLocalTime } from "@/lib/date";
import { calculateDebtSplit, debtSplitToInput } from "@/lib/debt-split";
import {
	compareFinancialAccountsByOptionLabel,
	getFinancialAccountOptionLabel,
	getPointsConversion,
	getTransactionSourceAccounts,
	includeAccount,
	withoutUnusedHiddenAccounts,
} from "@/lib/financial-account";
import { loanContractService } from "@/lib/loan-contract-service";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { applyRecurrenceLink, type RecurrenceLinkChange } from "@/lib/recurrence-link";
import { getUpdatedStoreName } from "@/lib/store-name";
import { toast } from "@/lib/toast";
import { getTransactionFormAccounts } from "@/lib/transaction-form-accounts";
import { useAuthStore } from "@/stores/auth";
import { useCurrencyStore } from "@/stores/currency";
import {
	describeSides,
	isCryptoAccount,
	networkPayload,
	normalizeSides,
	sidesError,
} from "../../crypto-sides";
import { laterLoanOperation, loanPaidBy, payableLoans } from "../../loan-payment";
import { SwapAccountsButton } from "../../SwapAccountsButton";
import { TransactionDetailsFields } from "../../TransactionDetailsFields";
import { LoanPaymentField } from "./LoanPaymentField";

const REDEMPTION_KIND_LABELS = {
	BILL_PAYMENT: "Pagar fatura",
	CASH: "Dinheiro em conta",
	MILES: "Milhas ou programa",
	PRODUCT: "Produto ou serviço",
} as const;

function validAssetAmount(value: string, code: string) {
	try {
		return decimalToUnits(value, code) > 0n;
	} catch {
		return false;
	}
}

function createDraft(transaction: Transaction) {
	const fees: FinancialFee[] = transaction.fees ?? [];
	return {
		amount: String(transaction.originalAmount ?? transaction.amount),
		currency: transaction.currency ?? "BRL",
		date: transaction.date.slice(0, 10),
		destinationAmount: transaction.destinationAmount == null ? "" : String(transaction.destinationAmount),
		destinationCurrency: transaction.destinationCurrency ?? "",
		destinationFinancialAccountId: transaction.destinationFinancialAccountId ?? "",
		destinationNetworkId: transaction.destinationNetworkId ?? "",
		fees,
		isHidden: transaction.isHidden ?? false,
		originFinancialAccountId: transaction.originFinancialAccountId ?? "",
		originNetworkId: transaction.originNetworkId ?? "",
		paymentAmount: transaction.paymentAmount == null ? "" : String(transaction.paymentAmount),
		paymentCreditCardId: transaction.paymentCreditCardId ?? "",
		storeName: transaction.storeName ?? "",
		tags: transaction.tags ?? [],
		time: formatLocalTime(transaction.time) ?? "",
		type: transaction.type,
	};
}

export function EditTransactionForm({
	account,
	onOpenChange,
	open,
	transaction,
}: {
	account?: FinancialAccount;
	onOpenChange: (open: boolean) => void;
	open: boolean;
	transaction: Transaction | null;
}) {
	const queryClient = useQueryClient();
	const identity = useCacheIdentity();
	const [rawDraft, setDraft] = useState(() => (transaction ? createDraft(transaction) : null));
	const fiatFallback = useCurrencyStore(state => state.currency);
	const [isDebt, setIsDebt] = useState(Boolean(transaction?.debtSplit));
	const [debtSplit, setDebtSplit] = useState<DebtSplitInput>(() => ({
		...debtSplitToInput(transaction?.debtSplit),
		currency: transaction?.linkedDebt?.currency ?? transaction?.bookingCurrency ?? "BRL",
	}));
	const [description, setDescription] = useDebouncedInput(transaction?.description ?? "", () => undefined);
	const [recurrenceChange, setRecurrenceChange] = useState<RecurrenceLinkChange>(undefined);
	const [selectedLoanId, setSelectedLoanId] = useState("");
	const [selectedLoanMode, setSelectedLoanMode] = useState<"FRONT" | "BACK">("BACK");
	const ownerLabel = useOwnerLabel();
	const contacts = useAcceptedContacts();
	const sharedOwnerName = useOwnerName(transaction?.counterpartOwnerId ?? "");
	const currentUserId = useAuthStore(state => state.user?.id);
	const isGuestMode = useAuthStore(state => state.isGuestMode);
	// A loan's disbursement credit is controlled by the contract: only descriptive fields are editable.
	const isLoanCredit = useLoanDisbursementIds().has(transaction?.id ?? "");
	const accountsQuery = useQuery({
		enabled: identity !== null && open,
		queryFn: () => dataService.accounts.getAllIncludingHidden(),
		queryKey: [...queryKeys.accounts.list(identity!), "including-hidden"],
	});
	const accounts = useMemo(
		() =>
			includeAccount(
				withoutUnusedHiddenAccounts(accountsQuery.data, [
					transaction?.originFinancialAccountId,
					transaction?.destinationFinancialAccountId,
				]),
				account,
			),
		[
			accountsQuery.data,
			account,
			transaction?.originFinancialAccountId,
			transaction?.destinationFinancialAccountId,
		],
	);
	const originAccount = accounts?.find(item => item.id === rawDraft?.originFinancialAccountId);
	const destinationAccount = accounts?.find(item => item.id === rawDraft?.destinationFinancialAccountId);
	// Assets, networks and fees follow the chosen accounts: derived on render, never stored.
	const draft = useMemo(
		() => (rawDraft ? normalizeSides(rawDraft, originAccount, destinationAccount, fiatFallback) : null),
		[rawDraft, originAccount, destinationAccount, fiatFallback],
	);
	const payableStatementsQuery = useQuery({
		enabled: identity !== null && open && draft?.type === "EXPENSE",
		queryFn: () => dataService.creditCards.getAll(),
		queryKey: queryKeys.creditCards.list(identity!),
	});

	const loansQuery = useQuery({
		enabled: identity !== null && open && draft?.type === "EXPENSE" && !isGuestMode,
		queryFn: () => dataService.loans.getAll(),
		queryKey: queryKeys.loans.list(identity!),
	});
	const redemptionQuery = useQuery({
		enabled: open && !isGuestMode && Boolean(transaction?.id),
		queryFn: () =>
			getPointsRedemptionsByTransactionByTransactionId({
				path: { transactionId: transaction!.id },
			}).then(result => result.data),
		queryKey: ["points-redemption", transaction?.id],
		retry: false,
	});
	const redemption = redemptionQuery.data;
	const programsQuery = useQuery({
		enabled: open && Boolean(redemption),
		queryFn: () => getRewardsPrograms({}).then(result => result.data),
		queryKey: ["rewards-programs"],
	});
	const [redemptionProgramId, setRedemptionProgramId] = useState("");
	const [redemptionUnits, setRedemptionUnits] = useState("");
	const [redemptionReferenceAmount, setRedemptionReferenceAmount] = useState("");
	const [redemptionReferenceCurrency, setRedemptionReferenceCurrency] = useState("");
	useEffect(() => {
		if (!redemption) return;
		setRedemptionProgramId(redemption.programId ?? "");
		setRedemptionUnits(redemption.receivedUnits ?? "");
		setRedemptionReferenceAmount(redemption.referenceAmount ?? "");
		setRedemptionReferenceCurrency(redemption.referenceCurrency ?? "");
	}, [redemption]);

	const initializedTransaction = useRef<string | null>(null);
	useEffect(() => {
		if (!open) {
			initializedTransaction.current = null;
			return;
		}
		if (!transaction || initializedTransaction.current === transaction.id) return;
		initializedTransaction.current = transaction.id;
		setDraft(createDraft(transaction));
		setRecurrenceChange(undefined);
		setSelectedLoanId("");
		setSelectedLoanMode("BACK");
		setIsDebt(Boolean(transaction.debtSplit));
		setDebtSplit({
			...debtSplitToInput(transaction.debtSplit),
			currency: transaction.linkedDebt?.currency ?? transaction.bookingCurrency ?? "BRL",
		});
		setDescription(transaction.description ?? "");
	}, [open, setDescription, transaction]);

	const update = useMutation({
		meta: { cacheOperations: ["transaction", "recurring", "loan"] },
		mutationFn: async (input: {
			/** Loan the expense starts paying; cleared once associated. */
			loanId?: string;
			loanMode?: "FRONT" | "BACK";
			recurrenceChange: RecurrenceLinkChange;
			transaction: Transaction;
			draft: ReturnType<typeof createDraft>;
			isDebt: boolean;
			debtSplit: DebtSplitInput;
			editsLinkedDebt: boolean;
			description: string;
		}) => {
			const { transaction, draft, isDebt, debtSplit, description, editsLinkedDebt, recurrenceChange } =
				input;
			const storeName = getUpdatedStoreName(
				transaction.storeName,
				draft.type === "EXPENSE" ? draft.storeName : null,
			);
			const sides = splitTransferSides(
				{
					destination: draft.destinationFinancialAccountId,
					origin: draft.originFinancialAccountId,
				},
				{
					personId: transaction.counterpartUserId,
					stillLinked:
						draft.type === "TRANSFER" &&
						!(draft.originFinancialAccountId && draft.destinationFinancialAccountId),
				},
			);
			const updated = await dataService.transactions.update(
				transaction.id,
				isLoanCredit
					? {
							description: description.trim(),
							isHidden: draft.isHidden,
							tags: draft.tags,
							time: draft.time || null,
						}
					: {
							amount: isCryptoAsset(draft.currency)
								? draft.amount
								: Number.parseFloat(draft.amount),
							bookingCurrency: isCryptoAsset(draft.currency)
								? draft.currency
								: (transaction.bookingCurrency ?? draft.currency),
							...(sides.contactUserId !== undefined && {
								contactUserId: draft.type === "TRANSFER" ? sides.contactUserId : null,
							}),
							currency: draft.currency,
							date: draft.date,
							debtSplit: isDebt && !isCryptoAsset(draft.currency) ? debtSplit : null,
							...(editsLinkedDebt && { editsLinkedDebt }),
							description: description.trim(),
							...networkPayload(draft),
							destinationAmount:
								draft.type === "TRANSFER" &&
								draft.destinationAmount &&
								(pointsConversion.counterpart !== null ||
									(draft.destinationCurrency || draft.currency) !== draft.currency)
									? isCryptoAsset(draft.destinationCurrency || draft.currency)
										? draft.destinationAmount
										: Number(draft.destinationAmount)
									: undefined,
							destinationCurrency: draft.destinationCurrency || draft.currency,
							destinationFinancialAccountId: sides.destinationFinancialAccountId || null,
							fees: draft.fees,
							isHidden: draft.isHidden,
							originFinancialAccountId: sides.originFinancialAccountId || null,
							paymentAmount:
								draft.paymentCreditCardId && draft.paymentAmount
									? Number(draft.paymentAmount)
									: undefined,
							paymentCreditCardId: draft.paymentCreditCardId || null,
							...(storeName !== undefined && { storeName }),
							...(redemption && {
								redemption: {
									kind: redemption.kind,
									programId:
										redemptionIsPointsTransfer || !redemptionProgramId
											? null
											: redemptionProgramId,
									receivedUnits: redemptionIsPointsTransfer
										? null
										: redemptionUnits.trim() || null,
									referenceAmount:
										redemption.kind === "MILES" || redemption.kind === "PRODUCT"
											? redemptionReferenceAmount.trim() || null
											: null,
									referenceCurrency:
										redemption.kind === "MILES" || redemption.kind === "PRODUCT"
											? redemptionReferenceCurrency || null
											: null,
								},
							}),
							tags: draft.tags,
							time: draft.time || null,
							type: draft.type,
						},
			);
			// After the update, so the receipt takes the saved value, date and account.
			if (input.loanId) {
				await loanContractService.associateTransaction(
					input.loanId,
					transaction.id,
					input.loanMode ?? "BACK",
				);
				// "Tentar novamente" reuses these variables and must not pay the loan twice.
				input.loanId = undefined;
			}
			if (!isLoanCredit)
				await applyRecurrenceLink({
					change: recurrenceChange,
					current: transaction.recurrenceId
						? {
								date: transaction.recurrenceOccurrenceDate,
								recurrenceId: transaction.recurrenceId,
							}
						: null,
					kind: "TRANSACTION",
					recordId: transaction.id,
				});
			return updated;
		},
		onError: (error, variables, context) => {
			toast.dismiss(context?.toastId);
			toast.error(error.message, {
				action: { label: "Tentar novamente", onClick: () => update.mutate(variables) },
			});
		},
		onMutate: () => {
			onOpenChange(false);
			return { toastId: toast.loading("Salvando transação…") };
		},
		onSuccess: async (_, __, context) => {
			toast.success("Transação atualizada.", { id: context?.toastId, position: "bottom-right" });
		},
	});

	if (!transaction || !draft) return null;
	const sides = describeSides(draft.type, originAccount, destinationAccount);
	const sidesMessage = sidesError(draft, originAccount, destinationAccount);
	const originIsCrypto = sides.originCrypto;
	const paidLoan = loanPaidBy(loansQuery.data ?? [], transaction.id);
	const loanOptions =
		draft.type === "EXPENSE" &&
		!paidLoan &&
		!draft.paymentCreditCardId &&
		!originIsCrypto &&
		!isCryptoAsset(draft.currency)
			? payableLoans(loansQuery.data ?? [], originAccount ?? transaction)
			: [];
	const selectedLoan = loanOptions.find(loan => loan.id === selectedLoanId);
	const laterOperation = laterLoanOperation(selectedLoan, draft.date);
	const writableAccounts = writableRows(accounts ?? []);
	// A transfer may span accounts of two people: the backend keeps it as two linked rows, one per ledger.
	const balanceDestinationAccounts = writableAccounts
		.filter(account => account.type !== "CREDIT_CARD")
		.toSorted(compareFinancialAccountsByOptionLabel);
	// A linked one-sided transfer keeps the other person's side. Only the person who linked it may point it at
	// another account; everyone else sees that side read-only.
	const partnerId =
		transaction.counterpartFinancialAccountId ??
		(transaction.counterpartUserId ? contactSideValue(transaction.counterpartUserId) : "");
	const unassigned = !draft.originFinancialAccountId && !draft.destinationFinancialAccountId;
	const linkedSide =
		draft.type === "TRANSFER" && partnerId
			? unassigned
				? ownTransferSide(transaction) === "origin"
					? "destination"
					: "origin"
				: !draft.originFinancialAccountId
					? "origin"
					: !draft.destinationFinancialAccountId
						? "destination"
						: null
			: null;
	const canRelink = !transaction.linkedByUserId || transaction.linkedByUserId === currentUserId;
	const lockedSide = canRelink ? null : linkedSide;
	// The account list follows the active view, so another person's account may be missing from it while the
	// transfer still points at it: once the list has loaded, an unlisted account counts as theirs.
	const sideOwner = (accountId: string, listed: FinancialAccount | undefined) =>
		listed || !accountId || !accounts ? ownerKey(listed) : `unlisted:${accountId}`;
	// Either side of a transfer between people takes a debt: money sent is owed back, money received settles or is owed.
	const personTransfer =
		draft.type === "TRANSFER"
			? transferWithPerson({
					destination: draft.destinationFinancialAccountId,
					destinationOwner: sideOwner(draft.destinationFinancialAccountId, destinationAccount),
					linkedSide,
					origin: draft.originFinancialAccountId,
					originOwner: sideOwner(draft.originFinancialAccountId, originAccount),
					rowOwner: ownerKey(transaction),
				})
			: null;
	// The receiving row edits the debt kept on the sending row when it has access to it and none of its own.
	const linkedDebt =
		draft.type === "TRANSFER" && !draft.originFinancialAccountId ? transaction.linkedDebt : null;
	const debtApplies = draft.type !== "TRANSFER" || personTransfer !== null || Boolean(linkedDebt);
	const debtCurrency = linkedDebt?.currency ?? transaction.bookingCurrency ?? "BRL";
	// The sending side may have paid fees on top of the received amount.
	const debtAmountOf = (amount: string) => {
		if (!linkedDebt) return Number(amount) * Number(transaction.exchangeRate ?? 1);
		if (linkedDebt.currency !== transaction.bookingCurrency) return Number(linkedDebt.amount);
		return Number(amount) + Number(linkedDebt.amount) - Number(transaction.amount);
	};
	// The linked side is named as an account only while the user has access to it; otherwise only the person is.
	const partnerAccount = accounts?.find(item => item.id === partnerId);
	const partnerOption = {
		label: partnerAccount
			? ownerLabel(getFinancialAccountOptionLabel(partnerAccount), partnerAccount)
			: transaction.counterpartAccountName || transaction.counterpartOwnerName || sharedOwnerName,
		value: partnerId,
	};
	const withPartnerIfLinked = <T extends { value: string }>(options: T[]) =>
		linkedSide === "destination" ? withPartner(options) : options;
	const withPartner = <T extends { value: string }>(options: T[]) =>
		partnerId && !options.some(option => option.value === partnerId)
			? [...options, partnerOption as unknown as T]
			: options;
	/** People offered on one side while the other side is an account of the user. */
	const contactOptions = (side: "destination" | "origin") => {
		const other =
			side === "origin" ? draft.destinationFinancialAccountId : draft.originFinancialAccountId;
		const otherAccount = side === "origin" ? destinationAccount : originAccount;
		const offered =
			draft.type === "TRANSFER" &&
			canRelink &&
			!contactIdOf(other) &&
			!(linkedSide && linkedSide !== side) &&
			(transaction.access ?? "OWNER") === "OWNER" &&
			!isCryptoAccount(otherAccount) &&
			otherAccount?.type !== "REWARDS";
		return offered
			? contacts.map(person => ({
					group: "Conhecidos",
					keywords: contactSearchKeywords(person),
					label: person.name,
					value: contactSideValue(person.personId),
				}))
			: [];
	};
	const pointsConversion = getPointsConversion({
		destination: accounts?.find(item => item.id === draft.destinationFinancialAccountId),
		hasCard: Boolean(draft.paymentCreditCardId),
		origin: accounts?.find(item => item.id === draft.originFinancialAccountId),
		type: draft.type,
	});
	const counterpartValue =
		pointsConversion.counterpart === "payment" ? draft.paymentAmount : draft.destinationAmount;
	const redemptionIsPointsTransfer = redemption?.kind === "MILES" && pointsConversion.counterpartIsPoints;
	const incomeDestinationAccounts = writableAccounts
		.filter(account => account.type !== "CREDIT_CARD")
		.toSorted(compareFinancialAccountsByOptionLabel);
	const sourceAccounts = getTransactionSourceAccounts(writableAccounts)
		.filter(account => !draft.paymentCreditCardId || !isCryptoAccount(account))
		.filter(
			account =>
				draft.type !== "TRANSFER" ||
				account.id !== draft.destinationFinancialAccountId ||
				isCryptoAccount(account),
		)
		.toSorted(compareFinancialAccountsByOptionLabel);
	const primaryAccounts = draft.type === "INCOME" ? incomeDestinationAccounts : sourceAccounts;
	const primaryAccountId =
		draft.type === "INCOME" ? draft.destinationFinancialAccountId : draft.originFinancialAccountId;
	const primaryAccountOptions = primaryAccounts.map(account => ({
		label: ownerLabel(getFinancialAccountOptionLabel(account), account),
		value: account.id,
	}));
	if (
		accountIdOf(primaryAccountId) &&
		!primaryAccountOptions.some(option => option.value === primaryAccountId)
	) {
		primaryAccountOptions.unshift({
			label:
				(draft.type === "INCOME" ? transaction.destinationName : transaction.originName) ||
				"Conta atual",
			value: primaryAccountId,
		});
	}
	const paymentCardOptions = writableRows(payableStatementsQuery.data ?? []).map(card => ({
		label: ownerLabel(getCreditCardDisplayName(card), card),
		value: card.id,
	}));
	if (
		draft.paymentCreditCardId &&
		!paymentCardOptions.some(option => option.value === draft.paymentCreditCardId)
	) {
		paymentCardOptions.unshift({
			label: transaction.creditCardName || "Cartão atual",
			value: draft.paymentCreditCardId,
		});
	}

	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<GlassDialogContent>
				<GlassDialogHeader
					description="Altere os dados da movimentação."
					icon={<LuPencil className="size-[18px]" />}
					title="Editar transação"
				/>
				<DialogBody className="m-0 min-h-0 flex-1">
					<div className={glassDialogBody}>
						<div>
							<div className="grid min-w-0 grid-cols-1 gap-3.5">
								<TransactionDetailsFields
									amount={draft.amount}
									amountIsPoints={pointsConversion.amountIsPoints}
									appearance="glass"
									bookingCurrency={draft.currency}
									counterpart={pointsConversion.counterpart}
									counterpartCurrency={
										pointsConversion.counterpart === "payment"
											? (transaction.paymentCurrency ?? undefined)
											: draft.destinationCurrency || draft.currency
									}
									counterpartIsPoints={pointsConversion.counterpartIsPoints}
									counterpartValue={counterpartValue}
									cryptoSides={{
										assetKind: sides.assetKind,
										destinationAssetKind: sides.destinationAssetKind,
										destinationNetwork:
											sides.destinationCrypto && draft.type === "TRANSFER"
												? {
														label: "Rede de destino",
														onChange: destinationNetworkId =>
															setDraft(current =>
																current
																	? { ...current, destinationNetworkId }
																	: current,
															),
														value: draft.destinationNetworkId,
													}
												: undefined,
										feeAssetKind: sides.feeAssetKind,
										feeDefaultNetworkId: draft.originNetworkId || undefined,
										originNetwork:
											draft.type === "INCOME" && sides.destinationCrypto
												? {
														label: "Rede",
														onChange: destinationNetworkId =>
															setDraft(current =>
																current
																	? { ...current, destinationNetworkId }
																	: current,
															),
														value: draft.destinationNetworkId,
													}
												: sides.originCrypto
													? {
															label:
																draft.type === "TRANSFER"
																	? "Rede de origem"
																	: "Rede",
															onChange: originNetworkId =>
																setDraft(current =>
																	current
																		? { ...current, originNetworkId }
																		: current,
																),
															value: draft.originNetworkId,
														}
													: undefined,
									}}
									currencyCode={draft.currency}
									date={draft.date}
									description={description}
									destinationAmount={draft.destinationAmount}
									entryId={transaction?.id}
									fees={draft.fees}
									isHidden={draft.isHidden}
									lockContractFields={isLoanCredit}
									onAmountChange={amount =>
										setDraft(current => (current ? { ...current, amount } : current))
									}
									onCounterpartChange={value =>
										setDraft(
											current =>
												current &&
												(pointsConversion.counterpart === "payment"
													? { ...current, paymentAmount: value }
													: { ...current, destinationAmount: value }),
										)
									}
									onCurrencyChange={currency =>
										setDraft(current => (current ? { ...current, currency } : current))
									}
									onDateChange={date =>
										setDraft(current => (current ? { ...current, date } : current))
									}
									onDescriptionChange={setDescription}
									onDestinationAmountChange={
										draft.type === "TRANSFER"
											? destinationAmount =>
													setDraft(current =>
														current ? { ...current, destinationAmount } : current,
													)
											: undefined
									}
									onDestinationCurrencyChange={
										draft.type === "TRANSFER"
											? destinationCurrency =>
													setDraft(current =>
														current
															? { ...current, destinationCurrency }
															: current,
													)
											: undefined
									}
									onFeesChange={fees =>
										setDraft(current => (current ? { ...current, fees } : current))
									}
									onIsHiddenChange={isHidden =>
										setDraft(current => (current ? { ...current, isHidden } : current))
									}
									onPaymentAmountChange={value =>
										setDraft(current => current && { ...current, paymentAmount: value })
									}
									onStoreNameChange={storeName =>
										setDraft(current => (current ? { ...current, storeName } : current))
									}
									onTagsChange={tags =>
										setDraft(current => (current ? { ...current, tags } : current))
									}
									onTimeChange={time =>
										setDraft(current => (current ? { ...current, time } : current))
									}
									onTypeChange={type => {
										if (type === "YIELD") return;
										setDraft(current =>
											current
												? {
														...current,
														...getTransactionFormAccounts(
															type === "TRANSFER"
																? current
																: {
																		...current,
																		destinationFinancialAccountId:
																			accountIdOf(
																				current.destinationFinancialAccountId,
																			),
																		originFinancialAccountId: accountIdOf(
																			current.originFinancialAccountId,
																		),
																	},
															type,
														),
														paymentCreditCardId:
															type === "EXPENSE"
																? current.paymentCreditCardId
																: "",
														type,
													}
												: current,
										);
									}}
									paymentAmount={draft.paymentAmount}
									paymentCurrency={
										payableStatementsQuery.data?.find(
											item => item.id === draft.paymentCreditCardId,
										)?.currency
									}
									showStore={draft.type === "EXPENSE"}
									storeName={draft.storeName}
									tags={draft.tags}
									time={draft.time}
									type={draft.type}
								/>
								{draft.type === "EXPENSE" && !originIsCrypto ? (
									<CustomSelect
										autoSelectSingle={false}
										disabled={payableStatementsQuery.isPending}
										label="Cartão para pagar"
										onValueChange={paymentCreditCardId => {
											setDraft(current =>
												current
													? {
															...current,
															paymentCreditCardId,
														}
													: current,
											);
											setIsDebt(false);
										}}
										options={paymentCardOptions}
										placeholder="Nenhum cartão selecionado"
										searchable
										value={draft.paymentCreditCardId}
										variant="glass"
									/>
								) : null}
								{redemption ? (
									<div className="grid gap-3 p-3" data-slot="glass-group">
										<p className="m-0 text-[13px] font-semibold text-[#c4c4d2]">
											Resgate de pontos — {REDEMPTION_KIND_LABELS[redemption.kind]}
										</p>
										{redemption.kind === "MILES" && !redemptionIsPointsTransfer ? (
											<NumericField
												decimalScale={4}
												id="edit-redemption-units"
												label="Unidades recebidas no programa"
												onValueChange={setRedemptionUnits}
												placeholder="18.000"
												required
												value={redemptionUnits}
											/>
										) : null}
										{redemption.kind === "PRODUCT" ||
										(redemption.kind === "MILES" && !redemptionIsPointsTransfer) ? (
											<>
												<CustomSelect
													autoSelectSingle={false}
													label="Programa"
													onValueChange={setRedemptionProgramId}
													options={[
														...(redemption.kind === "PRODUCT"
															? [{ label: "Nenhum", value: "" }]
															: []),
														...(programsQuery.data ?? []).map(item => ({
															label: item.name,
															value: item.id,
														})),
													]}
													placeholder="Selecione o programa"
													searchable
													value={redemptionProgramId}
													variant="glass"
												/>
												<MoneyField
													currencyCode={redemptionReferenceCurrency || "BRL"}
													id="edit-redemption-reference"
													label="Valor de referência (opcional)"
													onValueChange={setRedemptionReferenceAmount}
													required={false}
													value={redemptionReferenceAmount}
												/>
												<CurrencySelect
													assetKind="fiat"
													label="Moeda de referência"
													onValueChange={setRedemptionReferenceCurrency}
													required={false}
													value={redemptionReferenceCurrency}
												/>
											</>
										) : null}
									</div>
								) : null}
								<LoanPaymentField
									laterOperation={laterOperation}
									linked={paidLoan}
									loans={loanOptions}
									mode={selectedLoanMode}
									onModeChange={setSelectedLoanMode}
									onValueChange={setSelectedLoanId}
									value={selectedLoan?.id ?? ""}
								/>
								{debtApplies && !isLoanCredit ? (
									<div className="grid gap-3 p-3" data-slot="glass-group">
										<CheckboxField
											checkboxProps={{
												checked: isDebt,
												disabled: isCryptoAsset(draft.currency),
												id: "edit-transaction-is-debt",
												onCheckedChange: checked => {
													setIsDebt(checked === true);
												},
											}}
										>
											<span>Esta movimentação é de uma dívida</span>
										</CheckboxField>
										{isCryptoAsset(draft.currency) && (
											<p className="text-muted-foreground text-sm">
												Rateios de dívidas exigem moeda fiduciária.
											</p>
										)}
										{isDebt && !isCryptoAsset(draft.currency) ? (
											<DebtSplitEditor
												amount={debtAmountOf(draft.amount)}
												currencyCode={debtCurrency}
												onChange={value =>
													setDebtSplit({
														...value,
														currency: debtCurrency,
													})
												}
												ownerId={
													(linkedDebt
														? linkedDebt.ownerId !== currentUserId &&
															linkedDebt.ownerId
														: ownerKey(transaction)) || undefined
												}
												showParticipantDescriptions={
													draft.type !== "INCOME" &&
													(personTransfer !== "received" || Boolean(linkedDebt))
												}
												value={debtSplit}
											/>
										) : null}
									</div>
								) : null}
								{accountsQuery.isPending ||
								primaryAccountOptions.length > 0 ||
								linkedSide === "origin" ? (
									<CustomSelect
										disabled={
											accountsQuery.isPending ||
											accountsQuery.isError ||
											isLoanCredit ||
											lockedSide === "origin"
										}
										label={
											draft.type === "INCOME" ? "Conta de destino" : "Conta de origem"
										}
										onValueChange={accountId => {
											const assets = accounts?.find(
												item => item.id === accountId,
											)?.assets;
											const currency =
												assets?.length === 1 ? assets[0].assetCode : undefined;
											setDraft(current =>
												current
													? current.type === "INCOME"
														? {
																...current,
																...(currency && { currency }),
																destinationFinancialAccountId: accountId,
															}
														: {
																...current,
																...(currency && { currency }),
																destinationFinancialAccountId:
																	current.type === "TRANSFER"
																		? account && accountId !== account.id
																			? account.id
																			: current.destinationFinancialAccountId ===
																						accountId &&
																				  !isCryptoAccount(
																						accounts?.find(
																							item =>
																								item.id ===
																								accountId,
																						),
																				  )
																				? ""
																				: current.destinationFinancialAccountId
																		: current.destinationFinancialAccountId,
																originFinancialAccountId: accountId,
															}
													: current,
											);
										}}
										options={
											lockedSide === "origin"
												? [partnerOption]
												: linkedSide === "origin"
													? withPartner([
															...primaryAccountOptions,
															...contactOptions("origin"),
														])
													: [...primaryAccountOptions, ...contactOptions("origin")]
										}
										placeholder="Selecione a conta"
										required
										searchable
										value={
											linkedSide === "origin"
												? primaryAccountId || partnerId
												: primaryAccountId
										}
										variant="glass"
									/>
								) : null}
								{draft.type === "TRANSFER" &&
								!account &&
								!isLoanCredit &&
								draft.originFinancialAccountId &&
								draft.destinationFinancialAccountId ? (
									<SwapAccountsButton
										onSwap={() =>
											setDraft(current =>
												current
													? {
															...current,
															destinationFinancialAccountId:
																current.originFinancialAccountId,
															destinationNetworkId: current.originNetworkId,
															originFinancialAccountId:
																current.destinationFinancialAccountId,
															originNetworkId: current.destinationNetworkId,
														}
													: current,
											)
										}
									/>
								) : null}
								{draft.type === "TRANSFER" &&
								(accountsQuery.isPending ||
									balanceDestinationAccounts.length > 0 ||
									draft.destinationFinancialAccountId ||
									lockedSide === "destination") ? (
									<CustomSelect
										disabled={
											accountsQuery.isPending ||
											accountsQuery.isError ||
											lockedSide === "destination"
										}
										label="Conta de destino"
										onValueChange={destinationFinancialAccountId =>
											setDraft(current =>
												current
													? {
															...current,
															destinationFinancialAccountId,
															originFinancialAccountId:
																account &&
																destinationFinancialAccountId !== account.id
																	? account.id
																	: current.originFinancialAccountId,
														}
													: current,
											)
										}
										options={
											lockedSide === "destination"
												? [partnerOption]
												: withPartnerIfLinked([
														...balanceDestinationAccounts
															.filter(
																account =>
																	account.id !==
																		draft.originFinancialAccountId ||
																	isCryptoAccount(account),
															)
															.map(account => ({
																label: ownerLabel(
																	getFinancialAccountOptionLabel(account),
																	account,
																),
																value: account.id,
															})),
														...contactOptions("destination"),
														...(accountIdOf(
															draft.destinationFinancialAccountId,
														) &&
														!balanceDestinationAccounts.some(
															account =>
																account.id ===
																draft.destinationFinancialAccountId,
														)
															? [
																	{
																		label:
																			transaction.destinationName ||
																			"Conta atual",
																		value: draft.destinationFinancialAccountId,
																	},
																]
															: []),
													])
										}
										placeholder="Selecione o destino"
										required
										searchable
										value={
											linkedSide === "destination"
												? draft.destinationFinancialAccountId || partnerId
												: draft.destinationFinancialAccountId
										}
										variant="glass"
									/>
								) : null}
								{sidesMessage && (originIsCrypto || sides.destinationCrypto) ? (
									<p className="text-muted-foreground text-xs" role="status">
										{sidesMessage}
									</p>
								) : null}
							</div>
						</div>
						{!transaction.isRefund && !isLoanCredit && (
							<RecurrenceLinkField
								appearance="flow"
								current={
									transaction.recurrenceId
										? {
												date: transaction.recurrenceOccurrenceDate,
												recurrenceId: transaction.recurrenceId,
											}
										: null
								}
								date={draft.date}
								disabled={update.isPending}
								onChange={setRecurrenceChange}
								target={{ ...transaction, kind: "TRANSACTION" }}
								value={recurrenceChange}
							/>
						)}
						{transaction.type === "EXPENSE" &&
							!transaction.paymentCreditCardId &&
							(transaction.access ?? "OWNER") === "OWNER" && (
								<PurchaseCashbackSection
									currency={transaction.bookingCurrency ?? "BRL"}
									source={{ transactionId: transaction.id }}
								/>
							)}
					</div>
				</DialogBody>
				<GlassDialogFooter>
					<Button onClick={() => onOpenChange(false)} size="xl" type="button" variant="outline">
						Descartar
					</Button>
					<Button
						disabled={
							!validAssetAmount(draft.amount, draft.currency) ||
							(isCryptoAsset(draft.currency) &&
								!!draft.paymentCreditCardId &&
								!draft.paymentAmount) ||
							(pointsConversion.counterpart !== null &&
								!/^[+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(counterpartValue)) ||
							(draft.type === "TRANSFER" &&
								draft.destinationCurrency !== "" &&
								draft.destinationCurrency !== draft.currency &&
								!validAssetAmount(
									draft.destinationAmount,
									draft.destinationCurrency || draft.currency,
								)) ||
							draft.fees.some(
								fee =>
									!fee.name.trim() || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(String(fee.amount)),
							) ||
							(!primaryAccountId && !partnerId) ||
							sidesMessage !== null ||
							laterOperation !== null ||
							(isDebt && debtApplies && isCryptoAsset(draft.currency)) ||
							(isDebt &&
								debtApplies &&
								!isCryptoAsset(draft.currency) &&
								!calculateDebtSplit(debtAmountOf(draft.amount), debtSplit, debtCurrency)) ||
							(draft.type === "TRANSFER" &&
								!draft.destinationFinancialAccountId &&
								!partnerId) ||
							update.isPending
						}
						onClick={event => {
							const dialog = event.currentTarget.closest('[role="dialog"]');
							const raw = (id: string) =>
								dialog?.querySelector<HTMLInputElement>(`#${id}-raw`)?.value;
							const rawAmount = raw("transaction-amount");
							const submittedDraft = {
								...draft,
								amount: rawAmount ?? draft.amount,
								destinationAmount:
									raw("transaction-destination-amount") ??
									(pointsConversion.counterpart !== "payment"
										? raw("transaction-counterpart-amount")
										: undefined) ??
									draft.destinationAmount,
								fees: draft.fees.map((fee, index) => ({
									...fee,
									amount: raw(`fee-amount-${index}`) ?? fee.amount,
								})),
								paymentAmount:
									(pointsConversion.counterpart === "payment"
										? raw("transaction-counterpart-amount")
										: undefined) ?? draft.paymentAmount,
							};
							update.mutate({
								debtSplit,
								description,
								draft: submittedDraft,
								editsLinkedDebt: Boolean(linkedDebt),
								isDebt: isDebt && debtApplies,
								loanId: selectedLoan?.id,
								loanMode: selectedLoanMode,
								recurrenceChange,
								transaction,
							});
						}}
						size="xl"
						type="button"
						variant="default"
					>
						{update.isPending ? (
							<CatSpinner />
						) : (
							<LuCheck aria-hidden="true" className="size-4" />
						)}
						{update.isPending ? "Salvando…" : "Salvar"}
					</Button>
				</GlassDialogFooter>
			</GlassDialogContent>
		</Dialog>
	);
}
