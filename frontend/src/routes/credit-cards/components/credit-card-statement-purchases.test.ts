import { expect, test } from "bun:test";
import {
	formatInstallmentRanges,
	groupInstallmentEntries,
	isVisibleStatementPurchase,
} from "./credit-card-statement-purchases";

test("refunds appear in the statement only when they provide credit", () => {
	for (const installmentAmount of [0, -0]) {
		expect(isVisibleStatementPurchase({ installmentAmount, isRefund: true })).toBe(false);
	}
	for (const installmentAmount of [-0.01, -23.64]) {
		expect(isVisibleStatementPurchase({ installmentAmount, isRefund: true })).toBe(true);
	}
});

test("ordinary purchases remain visible regardless of their amount", () => {
	for (const installmentAmount of [0, 22.03, -10]) {
		expect(isVisibleStatementPurchase({ installmentAmount })).toBe(true);
	}
});

const installment = (id: string, over: Record<string, unknown> = {}) => ({
	id,
	installments: 10,
	parentId: "p1",
	...over,
});

test("groups installments of one purchase at the first position and keeps the rest", () => {
	const items = [
		installment("a"),
		{ id: "x", installments: 1 },
		installment("b"),
		installment("c", { parentId: "p2" }),
	];
	const result = groupInstallmentEntries(items, item => item);
	expect(result.map(row => row.type)).toEqual(["group", "single", "single"]);
	const [first] = result;
	expect(first).toMatchObject({ key: "p1", type: "group" });
	expect(first?.type === "group" && first.entries.map(item => item.id)).toEqual(["a", "b"]);
});

test("refunds, charges and forecasts never join a group", () => {
	const items = [
		installment("a"),
		installment("b", { isRefund: true }),
		installment("c", { isForecast: true }),
	];
	expect(groupInstallmentEntries(items, item => item).every(row => row.type === "single")).toBe(true);
});

test("formats installment numbers as ranges", () => {
	expect(formatInstallmentRanges([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toBe("1–10");
	expect(formatInstallmentRanges([7, 3, 4])).toBe("3–4, 7");
});
