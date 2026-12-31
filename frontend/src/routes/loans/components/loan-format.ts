import { createCurrencyFormatter } from "@/lib/format-currency";
export const formatCurrency = (value: number, currency = "BRL") =>
	createCurrencyFormatter(currency).format(value);
/** "Parcela 9" for one installment, "Parcelas 9 a 11, 13" for several; consecutive numbers collapse into ranges. */
export function formatInstallments(numbers: number[]): string {
	if (!numbers.length) return "";
	const parts: string[] = [];
	let start = numbers[0]!;
	let end = start;
	const push = () => parts.push(start === end ? String(start) : `${start} a ${end}`);
	for (const number of numbers.slice(1)) {
		if (number === end + 1) {
			end = number;
			continue;
		}
		push();
		start = end = number;
	}
	push();
	return `${numbers.length === 1 ? "Parcela" : "Parcelas"} ${parts.join(", ")}`;
}
