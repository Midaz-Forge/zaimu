import { describe, expect, test } from "bun:test";
import {
	activeAccountProfileName,
	calculateGrossYield,
	getYieldSettings,
	historicalYieldOverride,
	type InstitutionYieldPolicy,
	type YieldAccount,
} from "./projected-yield";
import { countryHolidayDates } from "./yield-calendar";

const standard: InstitutionYieldPolicy = {
	countryCode: "BR",
	currency: "BRL",
	effectiveDate: "2026-01-01",
	profileId: "standard",
	rules: [{ yieldReferencePercentage: 105, yieldReferenceType: "CDI" }],
};
const plus: InstitutionYieldPolicy = {
	...standard,
	profileId: "plus",
	rules: [{ yieldReferencePercentage: 120, yieldReferenceType: "CDI" }],
};
const account: YieldAccount = {
	countryCode: "BR",
	createdAt: "2026-01-01",
	currency: "BRL",
	defaultInstitutionProfileId: "standard",
	id: "a",
	institutionProfileChanges: [
		{ effectiveDate: "2026-03-01", profileId: "plus" },
		{ effectiveDate: "2026-04-01", profileId: "standard" },
	],
	institutionYieldPolicies: [standard, plus],
	type: "CHECKING",
};

describe("institution profile policy coverage", () => {
	test("default before first change, plus during March, standard from April without implicit expiry", () => {
		expect(getYieldSettings(account, "2026-02-28")).toBe(standard);
		expect(getYieldSettings(account, "2026-03-01")).toBe(plus);
		expect(getYieldSettings(account, "2026-04-01")).toBe(standard);
		expect(getYieldSettings(account, "2027-04-01")).toBe(standard);
	});
	test("same link selections apply independently to every account", () => {
		expect(getYieldSettings({ ...account, id: "b" }, "2026-03-10")).toBe(plus);
	});
	test("country and currency gaps remain uncovered", () => {
		expect(getYieldSettings({ ...account, countryCode: "US" }, "2026-03-10")).toBeUndefined();
		expect(getYieldSettings({ ...account, currency: "USD" }, "2026-03-10")).toBeUndefined();
	});
	test("pending policies cannot affect approved coverage", () => {
		expect(
			getYieldSettings(
				{ ...account, institutionYieldPolicies: [standard, { ...plus, status: "PENDING" }] },
				"2026-03-10",
			),
		).toBe(standard);
	});
	test("a profile without a policy in effect follows the default one", () => {
		const own = { ...plus, effectiveUntil: "2026-03-10" };
		const partial = { ...account, institutionYieldPolicies: [own, standard] };
		expect(getYieldSettings(partial, "2026-03-09")).toBe(own);
		expect(getYieldSettings(partial, "2026-03-10")).toBe(standard);
		// The profile's general rule still wins over a more specific default one.
		const general = { ...plus, countryCode: null };
		expect(
			getYieldSettings({ ...account, institutionYieldPolicies: [standard, general] }, "2026-03-10"),
		).toBe(general);
	});
	test("explicit zero account adjustment takes priority", () => {
		expect(
			getYieldSettings({ ...account, yieldFixedRate: 0, yieldPeriod: "YEARLY" }, "2026-03-10"),
		).toMatchObject({ yieldFixedRate: 0 });
	});
	test("retroactive personal histories keep priority over institutional revision", () => {
		const history = {
			effectiveDate: "2026-03-03",
			yieldReferencePercentage: 115,
			yieldReferenceType: "CDI" as const,
		};
		expect(getYieldSettings({ ...account, yieldRateHistories: [history] }, "2026-03-04")).toBe(history);
	});
	test("exclusive coverage end prevents stale rules", () => {
		expect(
			getYieldSettings(
				{ ...account, institutionYieldPolicies: [{ ...plus, effectiveUntil: "2026-03-10" }] },
				"2026-03-10",
			),
		).toBeUndefined();
	});
	test("merged private policies survive until explicit global adoption", () => {
		const legacy = {
			...plus,
			profileId: null,
			rules: [{ yieldReferencePercentage: 112, yieldReferenceType: "CDI" as const }],
		};
		const merged = {
			...account,
			globalRulesFrom: "2026-03-15",
			legacyInstitutionYieldPolicies: [legacy],
		};
		expect(getYieldSettings(merged, "2026-03-10")).toBe(legacy);
		expect(getYieldSettings(merged, "2026-03-15")).toBe(plus);
		expect(getYieldSettings({ ...merged, globalRulesFrom: null }, "2027-04-01")).toBe(legacy);
	});
	test("legacy links with no adoption cannot receive approved global rules retroactively", () => {
		expect(getYieldSettings({ ...account, globalRulesFrom: null }, "2026-03-10")).toBeUndefined();
		const legacy = { ...plus, profileId: null };
		expect(
			getYieldSettings(
				{ ...account, globalRulesFrom: null, institutionYieldPolicies: [legacy, plus] },
				"2026-03-10",
			),
		).toBe(legacy);
	});
	test("global adoption begins at explicit date", () => {
		expect(getYieldSettings({ ...account, globalRulesFrom: "2026-03-15" }, "2026-03-10")).toBeUndefined();
		expect(getYieldSettings({ ...account, globalRulesFrom: "2026-03-15" }, "2026-03-15")).toBe(plus);
	});
	test("country-specific policy wins over general policy", () => {
		const global = { ...plus, countryCode: null, effectiveDate: "2026-03-09" };
		expect(getYieldSettings({ ...account, institutionYieldPolicies: [global, plus] }, "2026-03-10")).toBe(
			plus,
		);
	});
	test("holidays follow account country even for same currency", () => {
		const countries = [
			{
				code: "BR",
				currencies: ["USD"],
				holidays: [{ date: "2026-04-21", id: "br", name: "BR" }],
				name: "Brazil",
			},
			{
				code: "US",
				currencies: ["USD"],
				holidays: [{ date: "2026-07-04", id: "us", name: "US" }],
				name: "US",
			},
		];
		expect([...countryHolidayDates(countries, "US")]).toEqual(["2026-07-04"]);
		expect([...countryHolidayDates(countries, "ZZ")]).toEqual([]);
	});
});

test("currency-independent policies keep identical nominal tiers across account currencies", () => {
	const policy: InstitutionYieldPolicy = {
		...standard,
		currency: null,
		rules: [
			{ upToBalance: 5000, yieldFixedRate: 1 },
			{ upToBalance: null, yieldFixedRate: 0.5 },
		],
		yieldPeriod: "MONTHLY",
	};
	const base = { ...account, institutionYieldPolicies: [policy] };
	const brl = getYieldSettings(base, "2026-02-01");
	const usd = getYieldSettings({ ...base, currency: "USD" }, "2026-02-01");
	expect(brl).toBe(policy);
	expect(usd).toBe(policy);
	expect(calculateGrossYield(6000, brl, {})).toBe(calculateGrossYield(6000, usd, {}));
});

test("new currency-independent version takes effect without changing historical coverage", () => {
	const current = { ...standard, currency: null, effectiveDate: "2026-02-01" };
	const base = { ...account, institutionYieldPolicies: [standard, current] };
	expect(getYieldSettings(base, "2026-01-31")).toBe(standard);
	expect(getYieldSettings({ ...base, currency: "USD" }, "2026-01-31")).toBeUndefined();
	expect(getYieldSettings(base, "2026-02-01")).toBe(current);
	expect(getYieldSettings({ ...base, currency: "USD" }, "2026-02-01")).toBe(current);
});

test("new scope wins over legacy currency on same date independent of input order", () => {
	const universal = { ...standard, currency: null };
	for (const policies of [
		[universal, standard],
		[standard, universal],
	]) {
		expect(getYieldSettings({ ...account, institutionYieldPolicies: policies }, "2026-02-01")).toBe(
			universal,
		);
	}
});

describe("account profiles", () => {
	const turbo = { yieldReferencePercentage: 121, yieldReferenceType: "CDI" as const };
	const base: YieldAccount = {
		...account,
		accountProfileChanges: [
			{ effectiveDate: "2026-05-01", name: "Cofrinho Turbinado", settings: turbo },
			{ effectiveDate: "2026-06-01" },
			{ effectiveDate: "2026-07-01", institutionProfileId: "plus", name: "Plus" },
		],
		institutionProfileChanges: [],
	};
	const percentage = (target: YieldAccount, day: string) => {
		const settings = getYieldSettings(target, day);
		return settings && "rules" in settings
			? settings.rules[0]?.yieldReferencePercentage
			: settings?.yieldReferencePercentage;
	};
	test("each period uses its profile and gaps return to the default rule", () => {
		expect(percentage(base, "2026-04-30")).toBe(105);
		expect(percentage(base, "2026-05-01")).toBe(121);
		expect(percentage(base, "2026-05-31")).toBe(121);
		expect(percentage(base, "2026-06-01")).toBe(105);
		expect(percentage(base, "2026-07-01")).toBe(120);
	});
	test("a profile replaces the account's own rule only while it is in force", () => {
		const custom = { ...base, yieldReferencePercentage: 100, yieldReferenceType: "CDI" as const };
		expect(percentage(custom, "2026-05-10")).toBe(121);
		expect(percentage(custom, "2026-06-10")).toBe(100);
		expect(percentage(custom, "2026-07-10")).toBe(120);
	});
	test("an institution profile without a rule for the day falls back to the default", () => {
		const target = {
			...base,
			institutionYieldPolicies: [standard, { ...plus, effectiveDate: "2026-08-01" }],
		};
		expect(percentage(target, "2026-07-10")).toBe(105);
		expect(percentage(target, "2026-08-01")).toBe(120);
	});
	test("an account choice does not depend on when the user adopted the global rules", () => {
		expect(percentage({ ...base, globalRulesFrom: null }, "2026-07-10")).toBe(120);
	});
	test("recalculating with an explicit institution profile ignores the timeline", () => {
		expect(historicalYieldOverride(base, "plus", "2026-05-10").settings).toMatchObject({
			profileId: "plus",
		});
	});
	test("names only the profile in force", () => {
		expect(activeAccountProfileName(base, "2026-04-30")).toBeUndefined();
		expect(activeAccountProfileName(base, "2026-05-10")).toBe("Cofrinho Turbinado");
		expect(activeAccountProfileName(base, "2026-06-10")).toBeUndefined();
	});
});
