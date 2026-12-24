import { describe, expect, test } from "bun:test";
import { getTransferDirection } from "./transfer-direction";

const transfer = {
	destinationFinancialAccountId: "destination",
	destinationName: "Destino",
	originFinancialAccountId: "origin",
	originName: "Origem",
	type: "TRANSFER" as const,
};

describe("getTransferDirection", () => {
	test("stays a transfer when both accounts are visible", () => {
		expect(getTransferDirection(transfer)).toBeUndefined();
	});

	test("follows the statement's account", () => {
		expect(getTransferDirection(transfer, "origin")).toBe("EXPENSE");
		expect(getTransferDirection(transfer, "destination")).toBe("INCOME");
	});

	test("reads as in or out when the other account is another person's", () => {
		expect(getTransferDirection({ ...transfer, destinationFinancialAccountId: null })).toBe("EXPENSE");
		expect(getTransferDirection({ ...transfer, originFinancialAccountId: null })).toBe("INCOME");
	});

	test("reads as in or out when the other account is not shared with the viewer", () => {
		const hidden = "Conta não compartilhada";
		expect(getTransferDirection({ ...transfer, destinationName: hidden })).toBe("EXPENSE");
		expect(getTransferDirection({ ...transfer, originName: hidden })).toBe("INCOME");
	});

	test("stays a transfer when the viewer can see the other person's account", () => {
		const row = {
			...transfer,
			access: "VIEW" as const,
			counterpartFinancialAccountId: "mine",
			destinationFinancialAccountId: null,
			ownerId: "other",
		};
		expect(getTransferDirection({ ...row, counterpartAccountType: "CHECKING" })).toBeUndefined();
		expect(getTransferDirection({ ...row, counterpartAccountType: null })).toBe("EXPENSE");
	});

	test("ignores other transaction types", () => {
		expect(getTransferDirection({ ...transfer, type: "EXPENSE" })).toBeUndefined();
	});
});
