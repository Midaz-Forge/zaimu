import type { BankSyncConnectionSummary } from "./types";

/** Who authorized the connection; it is the same for every account inside it. */
export const connectionHolderLabel = ({ holder }: Pick<BankSyncConnectionSummary, "holder">) =>
	holder ? `${holder.label} •••• ${holder.ending}` : "Titular não informado";

/** What the connection holds, e.g. `2 contas · 1 cartão · Renda fixa`. */
export function connectionSummary({ remoteAccounts }: Pick<BankSyncConnectionSummary, "remoteAccounts">) {
	const counts = { BANK: 0, CREDIT: 0, INVESTMENT: 0 };
	for (const { kind } of remoteAccounts) counts[kind]++;
	const parts = [
		counts.BANK && `${counts.BANK} ${counts.BANK === 1 ? "conta" : "contas"}`,
		counts.CREDIT && `${counts.CREDIT} ${counts.CREDIT === 1 ? "cartão" : "cartões"}`,
		counts.INVESTMENT && "Renda fixa",
	].filter(Boolean);
	return parts.join(" · ") || "Nenhuma conta recebida";
}
