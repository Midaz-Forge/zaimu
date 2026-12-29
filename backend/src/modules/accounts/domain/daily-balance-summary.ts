export interface DailyAccountBalance {
	accountId: string;
	balance: number | string;
	currency: string;
	date: string;
	/** Set for crypto: networks of one asset are separate positions, each with its own quote. */
	networkId?: string | null;
}

export function dailyBalanceSummary(rows: DailyAccountBalance[], date: string) {
	const accountEndingBalances = rows
		.filter(row => row.date === date)
		.map(row => ({
			amount: Number(row.balance),
			currency: row.currency,
			financialAccountId: row.accountId,
			...(row.networkId ? { networkId: row.networkId } : {}),
		}));
	const endingBalances = [
		...Map.groupBy(accountEndingBalances, row => `${row.currency}:${row.networkId ?? ""}`).values(),
	].map(values => ({
		amount: values.reduce((sum, row) => sum + row.amount, 0),
		currency: values[0]!.currency,
		...(values[0]!.networkId ? { networkId: values[0]!.networkId } : {}),
	}));
	return {
		accountEndingBalances,
		endingBalance: endingBalances.find(row => row.currency === "BRL")?.amount ?? 0,
		endingBalances,
	};
}
