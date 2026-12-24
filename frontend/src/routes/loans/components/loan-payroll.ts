interface PayrollCandidate {
	id: string;
	movement: string;
	isActive: boolean;
	destinationFinancialAccountId?: string | null;
	endDate?: string | null;
}

/** Incomes that can still pay a loan starting on `startDate`, plus the one already linked to it. */
export function payrollRecurrences<T extends PayrollCandidate>(
	rows: T[],
	startDate: string,
	linkedId: string,
) {
	return rows.filter(
		row =>
			row.id === linkedId ||
			(row.movement === "INCOME" &&
				row.isActive &&
				!!row.destinationFinancialAccountId &&
				(!row.endDate || row.endDate.slice(0, 10) >= startDate)),
	);
}
