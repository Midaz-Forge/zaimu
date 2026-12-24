import { expect, test } from "bun:test";
import type { NormalizedRecord } from "../domain/normalize";
import { withCardCalendar } from "./card-calendar";

const card = { dueDay: 3, statementDay: 27, workingDueDate: true };
const record = (installmentNumber: number) =>
	({
		date: "2026-12-11",
		incomplete: ["calendar"],
		installmentNumber,
		installments: 4,
		operation: "PURCHASE",
	}) as unknown as NormalizedRecord;

test("each unbilled installment is placed one cycle after the previous one", () => {
	expect([1, 2, 4].map(number => withCardCalendar(record(number), card).statementDate)).toEqual([
		"2026-12-27",
		"2027-01-27",
		"2027-03-27",
	]);
});
