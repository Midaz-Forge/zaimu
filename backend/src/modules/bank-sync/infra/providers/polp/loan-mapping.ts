import type { RemoteLoan, RemoteLoanPayment } from "../../../domain/remote";
import { isRaw, type Raw, text } from "./mapping";

/** Revolving credit: a limit in use, without installments or a term. */
const REVOLVING = new Set(["CHEQUE_ESPECIAL", "CONTA_GARANTIDA", "CAPITAL_GIRO_TETO_ROTATIVO"]);
const PERIOD_MONTHS: Record<string, number> = {
	ANUAL: 12,
	BIMESTRAL: 2,
	MENSAL: 1,
	SEMESTRAL: 6,
	TRIMESTRAL: 3,
};
/** Amounts come as decimal strings here, and as `{ amount, currency }` in other Polp resources. */
const amount = (value: unknown) => {
	const plain = text(isRaw(value) ? value.amount : value);
	const parsed = plain === null ? Number.NaN : Number(plain);
	return Number.isFinite(parsed) ? parsed : null;
};
const count = (value: unknown) => {
	const parsed = amount(value);
	return parsed !== null && Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
};
const date = (value: unknown) => {
	const day = text(value)?.slice(0, 10);
	return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
};
const rows = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter(isRaw) : []);

/** Percent per month: the contract's monthly rate, or the effective yearly one converted. */
function monthlyRate(raw: Raw) {
	const rates = rows(raw.interest_rates).map(rate => ({
		effective: text(rate.tax_type)?.toUpperCase() === "EFETIVA",
		period: text(rate.tax_periodicity)?.toUpperCase(),
		value: amount(rate.pre_fixed_rate),
	}));
	const monthly = rates.find(rate => rate.period === "AM" && rate.value);
	if (monthly) return Number((monthly.value! * 100).toFixed(6));
	const yearly = rates.find(rate => rate.period === "AA" && rate.effective && rate.value);
	return yearly ? Number((((1 + yearly.value!) ** (1 / 12) - 1) * 100).toFixed(6)) : null;
}

/** The bank repeats a payment on one line per installment it settled. */
export function mapLoanPayments(releases: unknown): RemoteLoanPayment[] {
	const payments = new Map<string, { cents: number; date: string; installments: Set<string> }>();
	for (const [index, raw] of rows(releases).entries()) {
		const paidOn = date(raw.paidDate ?? raw.paid_date);
		const value = amount(raw.paidAmount ?? raw.paid_amount);
		if (!paidOn || !value || value <= 0) continue;
		const id = text(raw.paymentId ?? raw.payment_id) ?? `${paidOn}:${value}:${index}`;
		const payment = payments.get(id) ?? { cents: 0, date: paidOn, installments: new Set<string>() };
		payment.cents += Math.round(value * 100);
		payment.installments.add(text(raw.instalmentId ?? raw.instalment_id) ?? `${id}:${index}`);
		payments.set(id, payment);
	}
	const settled = new Set<string>();
	return [...payments]
		.sort(([a, first], [b, second]) => first.date.localeCompare(second.date) || a.localeCompare(b))
		.map(([id, payment]) => {
			const fresh = [...payment.installments].filter(installment => !settled.has(installment));
			for (const installment of fresh) settled.add(installment);
			return { amount: payment.cents / 100, date: payment.date, id, installments: fresh.length };
		});
}

export function mapLoan(input: Raw, kind: RemoteLoan["kind"]): RemoteLoan | null {
	// Contract fields live at the root; `contract` is the legacy copy of them.
	const raw: Raw = {
		...(isRaw(input.contract) ? input.contract : {}),
		...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null)),
	};
	const id = text(raw.id);
	const product = text(raw.product_sub_type)?.toUpperCase() ?? "";
	const principal = amount(raw.contract_amount);
	if (!id || REVOLVING.has(product) || !principal || principal <= 0) return null;
	const schedule = isRaw(raw.scheduled_instalments) ? raw.scheduled_instalments : {};
	const paid = isRaw(raw.payments) ? raw.payments : {};
	const contractNumber = text(raw.contract_number);
	const next = amount(raw.next_instalment_amount);
	return {
		amortization: text(raw.amortization_scheduled)?.toUpperCase() === "SAC" ? "SAC" : "PRICE",
		contractNumber,
		currency: text(raw.currency)?.toUpperCase() ?? "BRL",
		firstDueDate: date(raw.first_instalment_due_date),
		id,
		identity: (text(raw.ipoc_code) ?? contractNumber ?? id).slice(0, 200),
		installmentAmount: next && next > 0 ? next : null,
		kind,
		lastDueDate: date(raw.due_date),
		monthlyRate: monthlyRate(raw),
		name: text(raw.product_name) ?? (kind === "LOAN" ? "Empréstimo" : "Financiamento"),
		outstandingBalance: amount(paid.contract_outstanding_balance),
		paidInstallments: count(schedule.paid_instalments ?? paid.paid_instalments),
		payments: mapLoanPayments(paid.releases),
		payroll: product === "CREDITO_PESSOAL_COM_CONSIGNACAO",
		periodMonths: PERIOD_MONTHS[text(raw.instalment_periodicity)?.toUpperCase() ?? ""] ?? null,
		principal,
		settledOn: date(raw.settlement_date),
		startDate: date(raw.contract_date),
		totalInstallments: count(schedule.total_number_of_instalments) || null,
	};
}
