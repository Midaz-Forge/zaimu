import { describe, expect, test } from "bun:test";
import { connectionHolderLabel, connectionSummary } from "./connection-identity";
import type { BankSyncConnectionSummary } from "./types";

const accounts = (...kinds: BankSyncConnectionSummary["remoteAccounts"][number]["kind"][]) => ({
	remoteAccounts: kinds.map((kind, index) => ({
		accountNumber: `${index}`,
		branchCode: "0001",
		cardNetwork: null,
		currencyCode: "BRL",
		id: `${index}`,
		kind,
		lastFourDigits: null,
		name: "Banco",
	})),
});

describe("connection identity", () => {
	test("names the holder, or says it is unknown", () => {
		expect(connectionHolderLabel({ holder: { ending: "0001-81", label: "CNPJ" } })).toBe(
			"CNPJ •••• 0001-81",
		);
		expect(connectionHolderLabel({ holder: null })).toBe("Titular não informado");
	});
	test("summarizes every account instead of showing the first one", () => {
		expect(connectionSummary(accounts("BANK", "CREDIT", "BANK", "INVESTMENT"))).toBe(
			"2 contas · 1 cartão · Renda fixa",
		);
		expect(connectionSummary(accounts("BANK"))).toBe("1 conta");
		expect(connectionSummary(accounts("CREDIT", "CREDIT"))).toBe("2 cartões");
		expect(connectionSummary(accounts())).toBe("Nenhuma conta recebida");
	});
});
