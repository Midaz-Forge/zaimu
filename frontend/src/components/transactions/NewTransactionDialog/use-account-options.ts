import { LuUser, LuWallet } from "react-icons/lu";
import { useOwnerLabel } from "@/components/sharing";
import { primaryCurrency } from "@/lib/account-assets";
import type { CreditCard, FinancialAccount } from "@/lib/api";
import type { Contact } from "@/lib/api/data-shares";
import { contactSearchKeywords, contactSideValue } from "@/lib/contact-side";
import { getCreditCardDisplayName } from "@/lib/credit-card";
import {
	getFinancialAccountDisplayName,
	getFinancialAccountOptionLabel,
	getFinancialAccountTypeLabel,
	isPointsAccount,
} from "@/lib/financial-account";
import { resolveInstitutionBrand } from "@/lib/institution-brand";
import { formatAmount } from "./amount-format";
import type { PickerOption } from "./OptionPicker";

/** Brand of an account's institution, falling back to its own name; the logo the backend stores wins. */
export function accountBrand(account: FinancialAccount | undefined) {
	const brand = resolveInstitutionBrand(
		account?.institution?.canonicalName,
		account?.institution?.name,
		...(account?.institution?.aliases ?? []),
		account?.institutionAlias,
		account?.name,
	);
	return { ...brand, logoUrl: account?.institution?.logoUrl || brand.logoUrl };
}

function accountBalance(account: FinancialAccount) {
	if (isPointsAccount(account)) {
		return account.pointsBalance === undefined
			? null
			: formatAmount(String(account.pointsBalance), "", true);
	}
	const currency = primaryCurrency(account);
	const balance = account.assets?.find(asset => asset.assetCode === currency)?.balance;
	return currency && balance !== undefined ? formatAmount(balance, currency) : null;
}

const isCashbackAccount = (account: FinancialAccount) =>
	account.type === "REWARDS" && account.rewardsAccount?.kind === "CASHBACK";

/** Names cashback accounts "Cashback …" instead of the generic "Recompensas …", which hides the bank when truncated. */
function accountLabel(account: FinancialAccount) {
	if (!isCashbackAccount(account)) return getFinancialAccountOptionLabel(account);
	const name = getFinancialAccountDisplayName(account);
	return /^cashback\b/i.test(name) ? name : `Cashback ${name}`;
}

/** Picker options for accounts and cards, with institution logo, type, owner and balance. */
export function useAccountOptions() {
	const ownerLabel = useOwnerLabel();
	const account = (item: FinancialAccount): PickerOption => {
		const brand = accountBrand(item);
		const label = ownerLabel(accountLabel(item), item);
		const balance = accountBalance(item);
		return {
			avatar:
				item.type === "CASH"
					? { color: "#22e39a", icon: LuWallet }
					: {
							color: brand.color,
							initial: (brand.label || label).charAt(0).toUpperCase(),
							logoUrl: brand.logoUrl,
						},
			description: [
				isCashbackAccount(item) ? "Cashback" : getFinancialAccountTypeLabel(item.type),
				item.isPrimary ? "Principal" : null,
				balance,
			]
				.filter(Boolean)
				.join(" · "),
			keywords: [brand.label, item.institution?.name ?? ""],
			label,
			value: item.id,
		};
	};
	const card = (item: CreditCard, cardAccount: FinancialAccount | undefined): PickerOption => {
		const brand = accountBrand(cardAccount);
		const label = ownerLabel(getCreditCardDisplayName(item), item);
		return {
			avatar: {
				color: brand.color,
				initial: (brand.label || label).charAt(0).toUpperCase(),
				logoUrl: brand.logoUrl,
			},
			description: item.currentStatement
				? `Fatura atual · vence ${item.currentStatement.dueDate.split("-").reverse().slice(0, 2).join("/")}`
				: `Vence todo dia ${item.dueDay}`,
			keywords: [brand.label],
			label,
			value: item.id,
		};
	};
	const contact = (item: Contact): PickerOption => ({
		avatar: item.image ? { logoUrl: item.image } : { color: "#a78bfa", icon: LuUser },
		description: "Conhecido",
		keywords: contactSearchKeywords(item),
		label: item.name,
		value: contactSideValue(item.personId),
	});
	return { account, card, contact };
}
