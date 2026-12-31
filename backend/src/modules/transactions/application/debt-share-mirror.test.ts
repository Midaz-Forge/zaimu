import { describe, expect, test } from "bun:test";
import { isDebtShareAccountType } from "./debt-share-mirror";

describe("debt share account types", () => {
	test("accepts balance accounts and refuses cards, rewards and crypto", () => {
		for (const type of ["CHECKING", "SAVINGS", "INVESTMENT", "CASH"])
			expect(isDebtShareAccountType(type)).toBe(true);
		for (const type of ["CREDIT_CARD", "REWARDS", "CRYPTO"])
			expect(isDebtShareAccountType(type)).toBe(false);
	});
});
