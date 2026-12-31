import { expect, test } from "bun:test";
import { getMoreMenu } from "./more-menu";

for (const layout of ["desktop", "mobile"] as const)
	test(`${layout} menu links straight to the account pages, without a settings hub`, () => {
		const account = getMoreMenu(layout, { bankSyncAvailable: true, isAdmin: false }).find(
			group => group.label === "Conta",
		);
		expect(account?.items.map(item => item.to)).toEqual([
			"/preferences",
			"/bank-sync",
			"/sharing",
			"/account",
			"/account",
		]);
	});
