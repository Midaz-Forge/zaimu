import { financialDateKey, financialTimeKey } from "@zaimu/finance/time-zone";
import { ensureAccountAssetCatalog } from "~/modules/accounts/application/account-assets";
import { attachCryptoHolding } from "~/modules/transactions/application/transaction-networks";
import { executeRaw, queryRaw } from "~/shared/infra/sql";
import { fromUnits, toUnits, truncateTo } from "../domain/decimal";
import type { AddressScope } from "./scope";

export interface LedgerScope {
	userId: string;
	accountId: string;
	addressId: string;
	networkId: string;
	nativeAsset: string | null;
	timeZone: string;
}

export const ledgerScope = (address: AddressScope, nativeAsset: string | null): LedgerScope => ({
	accountId: address.accountId,
	addressId: address.id,
	nativeAsset,
	networkId: address.networkId,
	timeZone: address.timeZone,
	userId: address.userId,
});

export interface MovementRecord {
	id: string;
	hash: string;
	direction: "IN" | "OUT";
	assetCode: string;
	amount: string;
	/** Network fee in the native asset, set on the one outgoing record that carries it. */
	fee: string | null;
	counterparty: string | null;
	occurredAt: Date;
	/** The transaction moved exactly one token out and one in. */
	trade: boolean;
	/** The other side is another address of the same account: nothing left it but the fee. */
	internal: boolean;
}

export type Outcome = "IGNORED" | "LINKED" | "POSTED" | "REVIEW";

interface Sibling extends Record<string, unknown> {
	id: string;
	addressId: string;
	accountId: string;
	direction: "IN" | "OUT";
	assetCode: string;
	amount: string;
	fee: string | null;
	state: Outcome;
	transactionId: string;
	originAccountId: string | null;
	destinationAccountId: string | null;
	/** Nothing else (split, loan, debt) hangs on the entry, so completing it into a transfer is safe. */
	free: boolean;
}

async function assetDecimals(assetCode: string) {
	await ensureAccountAssetCatalog(assetCode);
	const [asset] = await queryRaw<{ decimals: number }>(`SELECT "decimals" FROM "Asset" WHERE "code"=$1`, [
		assetCode,
	]);
	return asset?.decimals ?? 18;
}

const shorten = (address: string) =>
	address.length > 14 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
const feeJson = (scope: LedgerScope, fee: string | null) =>
	JSON.stringify(
		fee && scope.nativeAsset
			? [
					{
						amount: fee,
						assetCode: scope.nativeAsset,
						name: "Taxa de rede",
						networkId: scope.networkId,
						type: "FIXED",
					},
				]
			: [],
	);

const settle = (id: string, state: Outcome, transactionId: string | null, reason: string | null = null) =>
	executeRaw(
		`UPDATE "ChainSyncRecord" SET "state"=$2,"transactionId"=$3,"reason"=$4,"updatedAt"=now() WHERE "id"=$1`,
		[id, state, transactionId, reason],
	);

/** Booked debit: a fee in the moved asset is part of it, any other fee debits its own asset. */
const booked = (scope: LedgerScope, assetCode: string, amount: bigint, fee: string | null) =>
	fee && assetCode === scope.nativeAsset ? amount + toUnits(fee) : amount;

async function insertTransaction(scope: LedgerScope, record: MovementRecord, amount: bigint) {
	const id = crypto.randomUUID();
	const out = record.direction === "OUT";
	const party = record.counterparty ? ` ${out ? "para" : "de"} ${shorten(record.counterparty)}` : "";
	await executeRaw(
		`INSERT INTO "Transaction" ("id","userId","type","amount","originalAmount","currency","bookingCurrency","exchangeRate","date","time","description","fees","${out ? "origin" : "destination"}FinancialAccountId","${out ? "origin" : "destination"}NetworkId","createdAt","updatedAt")
		 VALUES ($1,$2,$3::"TransactionType",$4::numeric,$5::numeric,$6,$6,1,$7::date,$8::time,$9,$10::json,$11,$12,clock_timestamp(),now())`,
		[
			id,
			scope.userId,
			out ? "EXPENSE" : "INCOME",
			fromUnits(booked(scope, record.assetCode, amount, record.fee)),
			fromUnits(amount),
			record.assetCode,
			financialDateKey(record.occurredAt, scope.timeZone),
			financialTimeKey(record.occurredAt, scope.timeZone),
			`${out ? "Envio" : "Recebimento"} de ${record.assetCode}${party}`,
			feeJson(scope, record.fee),
			scope.accountId,
			scope.networkId,
		],
	);
	return id;
}

/** Records that already reached the book for the same on-chain transaction, on any address of the user. */
const siblings = (scope: LedgerScope, record: MovementRecord) =>
	queryRaw<Sibling>(
		`SELECT r."id",r."addressId",a."financialAccountId" AS "accountId",r."direction",r."assetCode",r."amount"::text AS "amount",r."fee"::text AS "fee",r."state",r."transactionId",
		 t."originFinancialAccountId" AS "originAccountId",t."destinationFinancialAccountId" AS "destinationAccountId",
		 (r."state"='POSTED' AND NOT EXISTS (SELECT 1 FROM "DebtSplit" d WHERE d."transactionId"=t."id")
		  AND NOT EXISTS (SELECT 1 FROM "DebtTransactionLink" d WHERE d."transactionId"=t."id")
		  AND NOT EXISTS (SELECT 1 FROM "LoanPayment" l WHERE l."transactionId"=t."id")) AS "free"
		 FROM "ChainSyncRecord" r JOIN "CryptoAccountAddress" a ON a."id"=r."addressId" JOIN "FinancialAccount" f ON f."id"=a."financialAccountId"
		 JOIN "Transaction" t ON t."id"=r."transactionId"
		 WHERE r."hash"=$1 AND r."id"<>$2 AND f."userId"=$3 AND a."networkId"=$4 AND r."direction"<>$5 AND r."assetCode" IS NOT NULL AND r."state" IN ('POSTED','LINKED')
		 ORDER BY r."id"`,
		[record.hash, record.id, scope.userId, scope.networkId, record.direction],
	);

interface Candidate extends Record<string, unknown> {
	id: string;
	exact: boolean;
}
/**
 * An entry the user already typed for this movement: same side, asset and network, at most a day apart (typed dates
 * follow the user's memory, not the block). Entries another record already claimed are taken.
 */
async function manualEntry(
	scope: LedgerScope,
	record: Pick<MovementRecord, "assetCode" | "direction" | "fee" | "occurredAt">,
	amount: bigint,
) {
	const out = record.direction === "OUT";
	const side = out
		? {
				account: "originFinancialAccountId",
				amount: `t."amount"`,
				asset: `t."bookingCurrency"`,
				network: "originNetworkId",
			}
		: {
				account: "destinationFinancialAccountId",
				amount: `COALESCE(t."destinationAmount",t."amount")`,
				asset: `COALESCE(t."destinationCurrency",t."bookingCurrency")`,
				network: "destinationNetworkId",
			};
	const [candidate] = await queryRaw<Candidate>(
		`SELECT t."id",(${side.amount} IN ($5::numeric,$6::numeric)) AS "exact" FROM "Transaction" t
		 WHERE t."userId"=$1 AND t."${side.account}"=$2 AND t."${side.network}"=$3 AND ${side.asset}=$4
		 AND t."date" BETWEEN $7::date-1 AND $7::date+1
		 AND ${side.amount} BETWEEN $5::numeric*0.99 AND $6::numeric*1.01
		 AND NOT EXISTS (SELECT 1 FROM "ChainSyncRecord" r WHERE r."transactionId"=t."id" AND r."direction"=$8)
		 ORDER BY "exact" DESC,abs(t."date"-$7::date),t."id" LIMIT 1`,
		[
			scope.userId,
			scope.accountId,
			scope.networkId,
			record.assetCode,
			fromUnits(amount),
			fromUnits(booked(scope, record.assetCode, amount, record.fee)),
			financialDateKey(record.occurredAt, scope.timeZone),
			record.direction,
		],
	);
	return candidate;
}

/** Turns the one-sided entry of the other half into the transfer (or trade) both halves are. */
async function completeTransfer(scope: LedgerScope, record: MovementRecord, amount: bigint, other: Sibling) {
	if (record.direction === "IN") {
		await executeRaw(
			`UPDATE "Transaction" SET "type"='TRANSFER',"destinationFinancialAccountId"=$2,"destinationNetworkId"=$3,"destinationAmount"=$4::numeric,"destinationCurrency"=$5,"description"=$6,"updatedAt"=now() WHERE "id"=$1`,
			[
				other.transactionId,
				scope.accountId,
				scope.networkId,
				fromUnits(amount),
				record.assetCode,
				transferDescription(other.assetCode, record.assetCode),
			],
		);
		return;
	}
	await executeRaw(
		`UPDATE "Transaction" SET "type"='TRANSFER',"originFinancialAccountId"=$2,"originNetworkId"=$3,"amount"=$4::numeric,"originalAmount"=$5::numeric,"currency"=$6,"bookingCurrency"=$6,"fees"=$7::json,
		 "destinationAmount"=$8::numeric,"destinationCurrency"=$9,"description"=$10,"updatedAt"=now() WHERE "id"=$1`,
		[
			other.transactionId,
			scope.accountId,
			scope.networkId,
			fromUnits(booked(scope, record.assetCode, amount, record.fee)),
			fromUnits(amount),
			record.assetCode,
			feeJson(scope, record.fee),
			other.amount,
			other.assetCode,
			transferDescription(record.assetCode, other.assetCode),
		],
	);
}
const transferDescription = (from: string, to: string) =>
	from === to ? `Transferência de ${from} entre carteiras` : `Troca de ${from} por ${to}`;

/** Coins that never left the account: only the fee was spent. */
async function neutralize(scope: LedgerScope, other: Sibling) {
	if (other.fee && scope.nativeAsset)
		await executeRaw(
			`UPDATE "Transaction" SET "amount"=$2::numeric,"originalAmount"=$2::numeric,"currency"=$3,"bookingCurrency"=$3,"fees"='[]'::json,"description"='Taxa de rede',"updatedAt"=now() WHERE "id"=$1`,
			[other.transactionId, other.fee, scope.nativeAsset],
		);
	else await executeRaw(`DELETE FROM "Transaction" WHERE "id"=$1`, [other.transactionId]);
	await settle(
		other.id,
		other.fee && scope.nativeAsset ? "POSTED" : "IGNORED",
		other.fee && scope.nativeAsset ? other.transactionId : null,
		"INTERNAL",
	);
}

/**
 * Puts one movement in the book, in this order: the other half already covers it, the user already typed it, the
 * other half can be completed into a transfer, or it is a new entry. `force` skips the search for typed entries.
 */
export async function postMovement(
	scope: LedgerScope,
	record: MovementRecord,
	force = false,
): Promise<Outcome> {
	const amount = truncateTo(toUnits(record.amount), await assetDecimals(record.assetCode));
	if (amount <= 0n) {
		await settle(record.id, "IGNORED", null, "DUST");
		return "IGNORED";
	}
	await attachCryptoHolding(scope.accountId, record.assetCode, scope.networkId);
	if (record.fee && scope.nativeAsset)
		await attachCryptoHolding(scope.accountId, scope.nativeAsset, scope.networkId);

	const halves = (await siblings(scope, record)).filter(other =>
		other.addressId === scope.addressId
			? record.trade && other.assetCode !== record.assetCode
			: other.assetCode === record.assetCode && toUnits(other.amount) === toUnits(record.amount),
	);
	const covering = halves.find(
		other =>
			(record.direction === "IN" ? other.destinationAccountId : other.originAccountId) ===
				scope.accountId &&
			other.originAccountId !== null &&
			other.destinationAccountId !== null,
	);
	if (covering) {
		await settle(record.id, "LINKED", covering.transactionId);
		return "LINKED";
	}
	const oneSided = halves.find(
		other => other.free && (other.originAccountId === null || other.destinationAccountId === null),
	);
	const returned =
		oneSided && oneSided.addressId !== scope.addressId && oneSided.accountId === scope.accountId;
	if (returned || record.internal) {
		if (returned) await neutralize(scope, oneSided);
		if (record.fee) {
			await postFee(scope, { amount: record.fee, id: record.id, occurredAt: record.occurredAt });
			return "POSTED";
		}
		await settle(record.id, "IGNORED", null, "INTERNAL");
		return "IGNORED";
	}
	if (!force) {
		const typed = await manualEntry(scope, record, amount);
		if (typed) {
			await settle(
				record.id,
				typed.exact ? "LINKED" : "REVIEW",
				typed.id,
				typed.exact ? null : "POSSIBLE_DUPLICATE",
			);
			return typed.exact ? "LINKED" : "REVIEW";
		}
	}
	if (oneSided) {
		await completeTransfer(scope, record, amount, oneSided);
		await settle(record.id, "POSTED", oneSided.transactionId);
		return "POSTED";
	}
	await settle(record.id, "POSTED", await insertTransaction(scope, record, amount));
	return "POSTED";
}

/** A network fee nothing else carries: approvals, failed transactions, moves of unknown tokens. */
export async function postFee(
	scope: LedgerScope,
	record: { id: string; amount: string; occurredAt: Date },
): Promise<Outcome> {
	const amount = toUnits(record.amount);
	if (!scope.nativeAsset || amount <= 0n) {
		await settle(record.id, "IGNORED", null, "DUST");
		return "IGNORED";
	}
	const typed = await manualEntry(
		scope,
		{ assetCode: scope.nativeAsset, direction: "OUT", fee: null, occurredAt: record.occurredAt },
		amount,
	);
	if (typed?.exact) {
		await settle(record.id, "LINKED", typed.id);
		return "LINKED";
	}
	await ensureAccountAssetCatalog(scope.nativeAsset);
	await attachCryptoHolding(scope.accountId, scope.nativeAsset, scope.networkId);
	const id = crypto.randomUUID();
	await executeRaw(
		`INSERT INTO "Transaction" ("id","userId","type","amount","originalAmount","currency","bookingCurrency","exchangeRate","date","time","description","originFinancialAccountId","originNetworkId","createdAt","updatedAt")
		 VALUES ($1,$2,'EXPENSE',$3::numeric,$3::numeric,$4,$4,1,$5::date,$6::time,'Taxa de rede',$7,$8,clock_timestamp(),now())`,
		[
			id,
			scope.userId,
			record.amount,
			scope.nativeAsset,
			financialDateKey(record.occurredAt, scope.timeZone),
			financialTimeKey(record.occurredAt, scope.timeZone),
			scope.accountId,
			scope.networkId,
		],
	);
	await settle(record.id, "POSTED", id);
	return "POSTED";
}
