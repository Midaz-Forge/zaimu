import { describe, expect, test } from "bun:test";
import { reviewPendencies, type ReviewPendencyFacts } from "./review-pendencies";

const clean: ReviewPendencyFacts = {
	bankChangedEntry: false,
	duplicated: false,
	foreignCurrency: false,
	invoicePayment: false,
	missing: [],
	refund: false,
};

describe("reviewPendencies", () => {
	test("asks for confirmation when nothing is identified", () => {
		expect(reviewPendencies(clean)).toEqual(["CONFIRMATION"]);
	});
	test("an anticipation absorbed by a refund only points to the refund", () => {
		expect(
			reviewPendencies({
				...clean,
				absorbedByRefund: true,
				anticipationWithoutOriginal: true,
				duplicated: true,
			}),
		).toEqual(["LINKED_TO_REFUND"]);
	});
	test("lists every reason the draft has, without repeating", () => {
		expect(
			reviewPendencies({
				...clean,
				bankChangedEntry: true,
				duplicated: true,
				missing: ["calendar", "total", "calendar", "unknown"],
			}),
		).toEqual(["BANK_CHANGED_ENTRY", "MISSING_CALENDAR", "MISSING_TOTAL", "POSSIBLE_DUPLICATE"]);
	});
});
