import { describe, expect, test } from "bun:test";
import type { FinancialAccount } from "@/lib/api";
import { cashbackDestinations, emptyProgram, programBody, programProblem } from "./program-input";

const account = (patch: object) =>
	({ access: "OWNER", assets: [], id: "a", type: "CHECKING", ...patch }) as unknown as FinancialAccount;

describe("cashback program form", () => {
	test("offers each crypto holding and leaves out cards, points and other people's accounts", () => {
		const options = cashbackDestinations(
			[
				account({ id: "checking" }),
				account({
					assets: [
						{ assetCode: "USDC", balance: "1", networkId: "eth" },
						{ assetCode: "USDC", balance: "1", networkId: "sol" },
					],
					id: "wallet",
					type: "CRYPTO",
				}),
				account({ id: "card", type: "CREDIT_CARD" }),
				account({ id: "points", rewardsAccount: { kind: "POINTS" }, type: "REWARDS" }),
				account({ access: "EDIT", id: "friend" }),
			],
			"BRL",
		);
		expect(options.map(option => option.value)).toEqual([
			"checking|BRL|",
			"wallet|USDC|eth",
			"wallet|USDC|sol",
		]);
	});

	test("asks for the account, the percentage and a deadline unless it falls at once", () => {
		expect(programProblem(emptyProgram)).toContain("conta");
		const draft = { ...emptyProgram, destination: "wallet|USDC|eth" };
		expect(programProblem(draft)).toContain("porcentagem");
		expect(programProblem({ ...draft, days: "0", rate: "2" })).toContain("dias");
		expect(programProblem({ ...draft, days: "", instant: true, rate: "2" })).toBeNull();
		expect(programBody({ ...draft, days: "60", rate: "2.5" })).toEqual({
			accountId: "wallet",
			assetCode: "USDC",
			estimatedDays: 60,
			networkId: "eth",
			rate: 2.5,
		});
		expect(
			programBody({ ...draft, destination: "checking|BRL|", instant: true, rate: "2" }),
		).toMatchObject({
			estimatedDays: null,
			networkId: undefined,
		});
	});
});
