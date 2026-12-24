import { isCryptoAsset } from "@zaimu/finance/money";
import { primaryCurrency } from "@/lib/account-assets";
import type { FinancialAccount } from "@/lib/api";
import { isPointsAccount } from "@/lib/financial-account";

/** Cashback of a program outside the institutions' rules, as typed in a purchase form. */
export interface CashbackProgramDraft {
	/** `account|asset|network`: a crypto account offers one option per asset and network. */
	destination: string;
	/** Credited with the purchase instead of waiting for a confirmation. */
	instant: boolean;
	days: string;
	rate: string;
}

export const emptyProgram: CashbackProgramDraft = { days: "30", destination: "", instant: false, rate: "" };

const destinationTypes = new Set(["CASH", "CHECKING", "CRYPTO", "REWARDS", "SAVINGS"]);

/** The user's own accounts that may receive cashback; points accounts hold no money. */
export const cashbackAccounts = (accounts: readonly FinancialAccount[]) =>
	accounts.filter(
		account =>
			destinationTypes.has(account.type) &&
			!isPointsAccount(account) &&
			(account.access ?? "OWNER") === "OWNER",
	);

export interface CashbackDestination {
	account: FinancialAccount;
	assetCode: string;
	networkId: string | null;
	value: string;
}

export const cashbackDestinations = (
	accounts: readonly FinancialAccount[],
	purchaseCurrency: string,
): CashbackDestination[] =>
	cashbackAccounts(accounts).flatMap(account => {
		const options =
			account.type === "CRYPTO"
				? account.assets
						.filter(asset => asset.networkId)
						.map(asset => ({ assetCode: asset.assetCode, networkId: asset.networkId ?? null }))
				: [{ assetCode: primaryCurrency(account) ?? purchaseCurrency, networkId: null }];
		return options.map(option => ({
			...option,
			account,
			value: [account.id, option.assetCode, option.networkId ?? ""].join("|"),
		}));
	});

const wholeDays = (days: string) => (/^\d{1,3}$/.test(days.trim()) ? Number(days) : 0);

export function programProblem(draft: CashbackProgramDraft) {
	if (!draft.destination) return "Escolha a conta que recebe o cashback";
	if (!(Number(draft.rate) > 0) || Number(draft.rate) > 100) return "Informe a porcentagem do cashback";
	if (!draft.instant && (wholeDays(draft.days) < 1 || wholeDays(draft.days) > 730))
		return "Informe em quantos dias ele deve cair (1 a 730)";
	return null;
}

/** Body of the API; call it only when `programProblem` finds nothing. */
export function programBody(draft: CashbackProgramDraft) {
	const [accountId = "", assetCode = "", networkId = ""] = draft.destination.split("|");
	return {
		accountId,
		assetCode: assetCode || undefined,
		estimatedDays: draft.instant ? null : wholeDays(draft.days),
		networkId: isCryptoAsset(assetCode) ? networkId || undefined : undefined,
		rate: Number(draft.rate),
	};
}

export type CashbackProgramBody = ReturnType<typeof programBody>;
