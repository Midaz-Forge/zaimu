import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CurrencySelect } from "@/components/currency";
import { writableRows } from "@/components/sharing";
import { TagPicker } from "@/components/tags";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormField } from "@/components/ui/FormField";
import { MoneyField } from "@/components/ui/MoneyField";
import { NumericField } from "@/components/ui/NumericField";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { primaryCurrency } from "@/lib/account-assets";
import {
	type FinancialAccount,
	getRewardsPrograms,
	type GetRewardsProgramsStatus200,
	postRewardsPrograms,
} from "@/lib/api";
import { getCreditCardDisplayName } from "@/lib/credit-card";
import { dataService } from "@/lib/dataService";
import { getLocalDateKey } from "@/lib/date";
import {
	getFinancialAccountDisplayName,
	getFinancialAccountOptionLabel,
	isPointsAccount,
} from "@/lib/financial-account";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { rewardsUnit } from "@/lib/rewards-unit";
import { toast } from "@/lib/toast";
import { AmountBox } from "./AmountBox";
import { DateTile } from "./DateTile";
import { flowHint, FlowLayout, useFlowSteps } from "./FlowLayout";
import { FlowSummary } from "./FlowSummary";

type RedemptionKind = "BILL_PAYMENT" | "CASH" | "MILES" | "PRODUCT";
type RedemptionDestination = "ACCOUNT" | "PROGRAM";
type RewardsProgram = GetRewardsProgramsStatus200[number];

const KIND_OPTIONS: { label: string; value: RedemptionKind }[] = [
	{ label: "Pagar fatura", value: "BILL_PAYMENT" },
	{ label: "Dinheiro em conta", value: "CASH" },
	{ label: "Milhas ou programa", value: "MILES" },
	{ label: "Produto ou serviço", value: "PRODUCT" },
];
const PROGRAM_TYPES: { label: string; value: RewardsProgram["type"] }[] = [
	{ label: "Companhia aérea", value: "AIRLINE" },
	{ label: "Loja", value: "STORE" },
	{ label: "Produto", value: "PRODUCT" },
	{ label: "Serviço", value: "SERVICE" },
	{ label: "Cartão-presente", value: "GIFT_CARD" },
	{ label: "Outro", value: "OTHER" },
];
const NEW_PROGRAM = "__new__";
const moneyAccountTypes = new Set(["CHECKING", "SAVINGS", "CASH", "INVESTMENT"]);

const pointsFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 });
const amount = (value: string) => {
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

/** Points redemption: bill payment, cash, miles/program or product; each records its own two sides. */
export function RedemptionFlow({
	account,
	onDiscard,
	onSaved,
}: {
	account?: FinancialAccount;
	onDiscard: () => void;
	onSaved: (title: string, summary: string) => void;
}) {
	const identity = useCacheIdentity();
	const flow = useFlowSteps();
	const accountsQuery = useQuery({
		enabled: identity !== null,
		queryFn: () => dataService.accounts.getAll(),
		queryKey: queryKeys.accounts.list(identity!),
	});
	const cardsQuery = useQuery({
		enabled: identity !== null,
		queryFn: () => dataService.creditCards.getAll(),
		queryKey: queryKeys.creditCards.list(identity!),
	});
	const programsQuery = useQuery({
		enabled: identity !== null,
		queryFn: () => getRewardsPrograms({}).then(result => result.data),
		queryKey: ["rewards-programs", identity],
	});
	const accounts = writableRows(accountsQuery.data ?? []);
	const pointsAccounts = accounts.filter(isPointsAccount);
	const sourceFixed = account && isPointsAccount(account);
	const [sourceId, setSourceId] = useState(sourceFixed ? account.id : (pointsAccounts[0]?.id ?? ""));
	const source = accounts.find(item => item.id === sourceId) ?? (sourceFixed ? account : undefined);
	const sourceUnit = rewardsUnit(source?.rewardsAccount);
	const sourceCurrency = primaryCurrency(source) ?? "BRL";
	const [kind, setKind] = useState<RedemptionKind>("BILL_PAYMENT");
	const [points, setPoints] = useState("");
	const [cardId, setCardId] = useState("");
	const [billAmount, setBillAmount] = useState("");
	const [destinationId, setDestinationId] = useState("");
	const [cashAmount, setCashAmount] = useState("");
	const [milesDestination, setMilesDestination] = useState<RedemptionDestination>("PROGRAM");
	const [milesAccountId, setMilesAccountId] = useState("");
	const [receivedUnits, setReceivedUnits] = useState("");
	const [programId, setProgramId] = useState(NEW_PROGRAM);
	const [newProgramName, setNewProgramName] = useState("");
	const [newProgramType, setNewProgramType] = useState<RewardsProgram["type"]>("AIRLINE");
	const [referenceAmount, setReferenceAmount] = useState("");
	const [referenceCurrency, setReferenceCurrency] = useState("");
	const [description, setDescription] = useDebouncedInput("", () => undefined);
	const [tags, setTags] = useState<string[]>([]);
	const [date, setDate] = useState(getLocalDateKey);
	const [tried, setTried] = useState(false);

	const cards = writableRows(cardsQuery.data ?? []);
	const card = cards.find(item => item.id === cardId);
	const moneyAccounts = accounts.filter(item => moneyAccountTypes.has(item.type));
	const destination = accounts.find(item => item.id === destinationId);
	const milesAccount = pointsAccounts.find(item => item.id === milesAccountId && item.id !== sourceId);
	const programs = programsQuery.data ?? [];
	const needsProgram = kind === "PRODUCT" || (kind === "MILES" && milesDestination === "PROGRAM");
	const needsReference = kind === "PRODUCT" || (kind === "MILES" && milesDestination === "PROGRAM");
	const effectiveReferenceCurrency =
		referenceCurrency || source?.rewardsAccount?.conversionCurrency || sourceCurrency;
	const refAmount = amount(referenceAmount);
	const refCurrency = referenceCurrency || source?.rewardsAccount?.conversionCurrency || "";
	const newProgramMissing =
		needsProgram && programId === NEW_PROGRAM && !newProgramName.trim() && kind !== "PRODUCT";

	const requirements: [string, boolean][] = [
		["conta de pontos", Boolean(source)],
		["pontos gastos", amount(points) !== null],
		...(kind === "BILL_PAYMENT"
			? ([
					["cartão", Boolean(card)],
					["valor abatido", amount(billAmount) !== null],
				] as [string, boolean][])
			: []),
		...(kind === "CASH"
			? ([
					["conta de destino", Boolean(destination)],
					["valor recebido", amount(cashAmount) !== null],
				] as [string, boolean][])
			: []),
		...(kind === "MILES"
			? milesDestination === "ACCOUNT"
				? ([
						["conta de pontos de destino", Boolean(milesAccount)],
						["unidades recebidas", amount(receivedUnits) !== null],
					] as [string, boolean][])
				: ([
						["programa", programId !== NEW_PROGRAM || Boolean(newProgramName.trim())],
						["unidades recebidas", amount(receivedUnits) !== null],
					] as [string, boolean][])
			: []),
		...(needsReference
			? ([
					[
						"valor e moeda de referência",
						(referenceAmount.trim() === "" && referenceCurrency === "") ||
							(refAmount !== null && Boolean(refCurrency)),
					],
				] as [string, boolean][])
			: []),
	];
	const missing = requirements.filter(([, ok]) => !ok).map(([name]) => name);
	const canSave = missing.length === 0;
	const baseReady = requirements.slice(0, 2).every(([, ok]) => ok);

	const create = useMutation({
		meta: { cacheOperations: ["transaction", "yield"] },
		mutationFn: async () => {
			let resolvedProgramId: string | undefined;
			if (needsProgram && programId === NEW_PROGRAM && newProgramName.trim()) {
				const created = await postRewardsPrograms({
					body: { name: newProgramName.trim(), type: newProgramType },
				}).then(result => result.data);
				resolvedProgramId = created.id;
			} else if (programId && programId !== NEW_PROGRAM) {
				resolvedProgramId = programId;
			}
			const isPointsDestination = kind === "MILES" && milesDestination === "ACCOUNT";
			const transaction = await dataService.transactions.create({
				amount: Number(points),
				bookingCurrency: sourceCurrency,
				currency: sourceCurrency,
				date,
				description: description.trim() || undefined,
				destinationAmount:
					kind === "CASH"
						? Number(cashAmount)
						: isPointsDestination
							? Number(receivedUnits)
							: undefined,
				destinationCurrency:
					kind === "CASH"
						? (primaryCurrency(destination) ?? sourceCurrency)
						: isPointsDestination
							? (primaryCurrency(milesAccount) ?? sourceCurrency)
							: undefined,
				destinationFinancialAccountId:
					kind === "CASH" ? destinationId : isPointsDestination ? milesAccountId : undefined,
				originFinancialAccountId: sourceId,
				paymentAmount: kind === "BILL_PAYMENT" ? Number(billAmount) : undefined,
				paymentCreditCardId: kind === "BILL_PAYMENT" ? cardId : undefined,
				redemption: {
					kind,
					programId: needsProgram && resolvedProgramId ? resolvedProgramId : undefined,
					receivedUnits:
						kind === "MILES" && milesDestination === "PROGRAM" ? receivedUnits : undefined,
					referenceAmount: needsReference && refAmount !== null ? referenceAmount : undefined,
					referenceCurrency: needsReference && refAmount !== null ? refCurrency : undefined,
				},
				tags,
				type: kind === "CASH" || isPointsDestination ? "TRANSFER" : "EXPENSE",
			});
			return transaction;
		},
		onError: error => {
			toast.error(error.message);
		},
		onSuccess: () => {
			onSaved("Resgate registrado", summary);
		},
	});

	const steps = [
		{ done: canSave, label: "Resgate", required: true },
		{
			done: Boolean(description.trim() || tags.length),
			label: "Detalhes",
			required: false,
		},
	];
	const summary = `Resgate de ${pointsFormat.format(Number(points || 0))} ${sourceUnit.balanceLabel}`;
	const submit = () => {
		if (create.isPending) return;
		if (!canSave) {
			setTried(true);
			flow.go(1);
			return;
		}
		create.mutate();
	};
	const required = (ok: boolean) => (tried && !ok ? "Obrigatório" : undefined);
	const programOptions = [
		...programs.map(item => ({ label: item.name, value: item.id })),
		{ label: "+ Novo programa", value: NEW_PROGRAM },
	];
	if (kind === "PRODUCT") programOptions.unshift({ label: "Nenhum", value: "" });

	const stepOne = (
		<>
			<CustomSelect
				disabled={Boolean(sourceFixed)}
				label="Conta de pontos"
				onValueChange={value => {
					setSourceId(value);
					setMilesAccountId("");
				}}
				options={pointsAccounts.map(item => ({
					label: `${getFinancialAccountDisplayName(item)} · ${pointsFormat.format(item.pointsBalance ?? 0)} ${rewardsUnit(item.rewardsAccount).symbol}`,
					value: item.id,
				}))}
				placeholder="Selecione a conta"
				required
				value={sourceId}
			/>
			<CustomSelect
				label="Tipo de resgate"
				onValueChange={value => setKind(value as RedemptionKind)}
				options={KIND_OPTIONS}
				placeholder="Selecione o tipo"
				required
				value={kind}
			/>
			<AmountBox
				assetCode={sourceCurrency}
				error={required(amount(points) !== null)}
				id="redemption-points"
				label={sourceUnit.named ? "Unidades gastas" : "Pontos gastos"}
				onValueChange={setPoints}
				points
				pointsUnit={sourceUnit.symbol}
				value={points}
			/>
			{kind === "BILL_PAYMENT" ? (
				<>
					<CustomSelect
						error={required(Boolean(card))}
						label="Cartão pago"
						onValueChange={setCardId}
						options={cards.map(item => ({
							label: getCreditCardDisplayName(item),
							value: item.id,
						}))}
						placeholder="Selecione o cartão"
						required
						value={cardId}
					/>
					<MoneyField
						currencyCode={card?.currency ?? sourceCurrency}
						id="redemption-bill-amount"
						label="Valor abatido na fatura"
						onValueChange={setBillAmount}
						required
						value={billAmount}
					/>
				</>
			) : null}
			{kind === "CASH" ? (
				<>
					<CustomSelect
						error={required(Boolean(destination))}
						label="Conta de destino"
						onValueChange={setDestinationId}
						options={moneyAccounts.map(item => ({
							label: getFinancialAccountOptionLabel(item),
							value: item.id,
						}))}
						placeholder="Selecione a conta"
						required
						value={destinationId}
					/>
					<MoneyField
						currencyCode={(destination && primaryCurrency(destination)) || sourceCurrency}
						id="redemption-cash-amount"
						label="Valor recebido"
						onValueChange={setCashAmount}
						required
						value={cashAmount}
					/>
				</>
			) : null}
			{kind === "MILES" ? (
				<>
					<CustomSelect
						label="Destino do resgate"
						onValueChange={value => setMilesDestination(value as RedemptionDestination)}
						options={[
							{ label: "Programa externo", value: "PROGRAM" },
							{ label: "Conta de pontos de outra instituição", value: "ACCOUNT" },
						]}
						placeholder="Selecione o destino"
						required
						value={milesDestination}
					/>
					{milesDestination === "ACCOUNT" ? (
						<>
							<CustomSelect
								error={required(Boolean(milesAccount))}
								label="Conta de pontos de destino"
								onValueChange={setMilesAccountId}
								options={pointsAccounts
									.filter(item => item.id !== sourceId)
									.map(item => ({
										label: getFinancialAccountDisplayName(item),
										value: item.id,
									}))}
								placeholder="Selecione a conta"
								required
								value={milesAccountId}
							/>
							<NumericField
								decimalScale={4}
								id="redemption-received-units"
								label={`Unidades recebidas (${rewardsUnit(milesAccount?.rewardsAccount).symbol})`}
								onValueChange={setReceivedUnits}
								placeholder="18.000"
								required
								value={receivedUnits}
							/>
						</>
					) : (
						<NumericField
							decimalScale={4}
							id="redemption-received-units"
							label="Unidades recebidas no programa"
							onValueChange={setReceivedUnits}
							placeholder="18.000"
							required
							value={receivedUnits}
						/>
					)}
				</>
			) : null}
			{needsProgram ? (
				<>
					<CustomSelect
						error={required(newProgramMissing || (kind !== "PRODUCT" && Boolean(programId)))}
						label="Programa"
						onValueChange={setProgramId}
						options={programOptions}
						placeholder="Selecione o programa"
						required={kind !== "PRODUCT"}
						searchable
						value={programId}
					/>
					{programId === NEW_PROGRAM ? (
						<>
							<FormField
								autoComplete="off"
								id="redemption-new-program-name"
								label="Nome do novo programa"
								name="redemption-new-program-name"
								onChange={event => setNewProgramName(event.currentTarget.value)}
								placeholder="Ex: LATAM Pass"
								type="text"
								value={newProgramName}
							/>
							<CustomSelect
								label="Tipo do programa"
								onValueChange={value => setNewProgramType(value as RewardsProgram["type"])}
								options={PROGRAM_TYPES}
								placeholder="Selecione o tipo"
								required
								value={newProgramType}
							/>
						</>
					) : null}
				</>
			) : null}
			{needsReference ? (
				<>
					<MoneyField
						currencyCode={effectiveReferenceCurrency}
						id="redemption-reference-amount"
						label="Valor de referência (opcional)"
						onValueChange={setReferenceAmount}
						required={false}
						value={referenceAmount}
					/>
					<CurrencySelect
						assetKind="fiat"
						label="Moeda de referência"
						onValueChange={setReferenceCurrency}
						required={false}
						value={referenceCurrency || source?.rewardsAccount?.conversionCurrency || ""}
					/>
				</>
			) : null}
			<FlowSummary ready={baseReady} text={summary} />
		</>
	);

	const stepTwo = (
		<>
			<FlowSummary ready={baseReady} text={summary} />
			<FormField
				autoComplete="off"
				id="redemption-description"
				label="Descrição"
				name="description"
				onChange={event => setDescription(event.currentTarget.value)}
				placeholder="Ex: Transferência para LATAM Pass"
				type="text"
				value={description}
			/>
			<TagPicker onValueChange={setTags} value={tags} />
			<DateTile id="redemption-date" label="Data" onValueChange={setDate} value={date} />
		</>
	);

	return (
		<FlowLayout
			canSave={canSave}
			flow={flow}
			hint={flowHint(missing, flow.step, steps.length)}
			onDiscard={onDiscard}
			onSubmit={submit}
			pending={create.isPending}
			saveLabel="Registrar resgate"
			steps={steps}
		>
			{flow.step === 1 ? stepOne : stepTwo}
		</FlowLayout>
	);
}
