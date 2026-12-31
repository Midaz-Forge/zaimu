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

	test("follows the viewer's own account when the listed row is the other person's", () => {
		const row = {
			...transfer,
			access: "EDIT" as const,
			counterpartAccountType: "CHECKING" as const,
			counterpartFinancialAccountId: "mine",
			counterpartOwnerId: "viewer",
			ownerId: "other",
		};
		const received = { ...row, originFinancialAccountId: null };
		const sent = { ...row, destinationFinancialAccountId: null };
		expect(getTransferDirection(received, undefined, "viewer")).toBe("EXPENSE");
		expect(getTransferDirection(sent, undefined, "viewer")).toBe("INCOME");
		expect(getTransferDirection(received, "destination", "viewer")).toBe("INCOME");
	});

	test("stays a transfer between two other people's visible accounts", () => {
		const row = {
			...transfer,
			access: "VIEW" as const,
			counterpartFinancialAccountId: "third",
			counterpartOwnerId: "third-person",
			destinationFinancialAccountId: null,
			ownerId: "other",
		};
		expect(
			getTransferDirection({ ...row, counterpartAccountType: "CHECKING" }, undefined, "viewer"),
		).toBeUndefined();
		expect(getTransferDirection({ ...row, counterpartAccountType: null }, undefined, "viewer")).toBe(
			"EXPENSE",
		);
	});

	test("a transfer waiting for an account already reads as in or out", () => {
		expect(getTransferDirection({ awaitingAccountSide: "DESTINATION", type: "TRANSFER" })).toBe("INCOME");
		expect(getTransferDirection({ awaitingAccountSide: "ORIGIN", type: "TRANSFER" })).toBe("EXPENSE");
	});

	test("ignores other transaction types", () => {
		expect(getTransferDirection({ ...transfer, type: "EXPENSE" })).toBeUndefined();
	});
});
