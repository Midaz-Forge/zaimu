import { expect, test } from "@playwright/test";

const SHOTS = process.env.INSTITUTION_MERGE_SCREENSHOTS;
const base = {
	accountTypes: null,
	aliases: [],
	creditCardRules: null,
	creditInstallmentRemainderOnFirst: null,
	creditRefundLaterStatementPolicy: null,
	creditRefundSameStatementPolicy: null,
	creditStatementClosingInclusive: null,
	currency: "BRL",
	logoUrl: null,
	operatingCountryCodes: ["BR"],
	status: "APPROVED",
	version: 1,
};
const source = "source";
const target = "target";
const conflictValues = {
	"creditCardRules.workingDueDate": {
		key: "creditCardRules.workingDueDate",
		kind: "RULE",
		source: true,
		target: false,
	},
	"policy:policy-one": {
		key: "policy:policy-one",
		kind: "POLICY",
		source: {
			accountType: null,
			countryCode: "BR",
			currency: "BRL",
			effectiveDate: "2026-02-01",
			effectiveUntil: "2026-03-01",
			profileName: "Padrão",
			rules: [
				{
					upToBalance: null,
					yieldFixedRate: 3,
					yieldReferencePercentage: null,
					yieldReferenceType: null,
				},
			],
			yieldPeriod: "MONTHLY",
			yieldTaxIds: [],
			yieldTaxMode: "DAILY",
			yieldTaxModes: null,
			yieldTaxRate: null,
		},
		target: [
			{
				accountType: null,
				countryCode: "BR",
				currency: "BRL",
				effectiveDate: "2026-01-01",
				effectiveUntil: null,
				profileName: "Padrão",
				rules: [
					{
						upToBalance: null,
						yieldFixedRate: 9,
						yieldReferencePercentage: null,
						yieldReferenceType: null,
					},
				],
				yieldPeriod: "MONTHLY",
				yieldTaxIds: [],
				yieldTaxMode: "DAILY",
				yieldTaxModes: null,
				yieldTaxRate: null,
			},
		],
	},
	"profile.default.cardNetwork": {
		key: "profile.default.cardNetwork",
		kind: "RULE",
		source: "VISA",
		target: "MASTERCARD",
	},
};

for (const width of [1280, 390])
	test(`merges an approved catalog institution showing the rule diff at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ height: 1000, width });
		const catalog = [
			{
				...base,
				creditCardRules: { cashback: null, workingDueDate: true },
				id: source,
				name: "Cartão Carrefour",
			},
			{
				...base,
				creditCardRules: {
					cashback: null,
					confirmed: ["workingDueDate"],
					workingDueDate: false,
				},
				id: target,
				name: "Carrefour",
			},
			{ ...base, id: "other", name: "Outro Banco" },
		];
		const sent: unknown[] = [];
		await page.route("**/*", route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.port !== "55452") return route.continue();
			if (url.pathname.endsWith("/review/catalog/source/merge-preview") && request.method() === "GET") {
				expect(url.searchParams.get("targetId")).toBe(target);
				return route.fulfill({ json: { conflicts: Object.values(conflictValues) } });
			}
			if (url.pathname.endsWith("/review/catalog/source/merge") && request.method() === "POST") {
				sent.push(request.postDataJSON());
				return route.fulfill({
					json: {
						accounts: 0,
						institutionId: target,
						sourceId: source,
						status: "APPROVED",
					},
				});
			}
			if (url.pathname.endsWith("/financial-institutions/reserved")) return route.fulfill({ json: [] });
			if (url.pathname.endsWith("/review/catalog")) return route.fulfill({ json: catalog });
			return route.fulfill({ json: [] });
		});
		const shot = async (name: string) => {
			if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
		};
		await page.goto("/tests/browser/fixtures/institution-supervision.html", {
			waitUntil: "domcontentloaded",
		});
		await page.getByRole("heading", { name: "Catálogo global" }).click();
		const row = page.locator("article").filter({ hasText: "Cartão Carrefour" });
		await row.getByRole("button", { name: "Mesclar" }).click();
		await shot("form");
		const destination = row.getByRole("combobox", { name: "Instituição de destino" });
		await destination.click();
		await page.getByRole("option", { name: "Carrefour" }).click();
		await expect(row.getByText("Regras definidas e diferentes")).toBeVisible();
		const due = row.getByRole("group", {
			name: "Regras de cartão - Vencimento em dia útil",
		});
		await expect(due.getByRole("button", { name: /Origem - Cartão Carrefour/ })).toContainText("Sim");
		await expect(due.getByRole("button", { name: /Destino - Carrefour/ })).toContainText("Não");
		const network = row.getByRole("group", { name: "Perfil Padrão - Bandeira padrão" });
		await expect(network.getByRole("button", { name: /Origem/ })).toContainText("Visa");
		await expect(network.getByRole("button", { name: /Destino/ })).toContainText("Mastercard");
		const policy = row.getByRole("group", { name: "Política de rendimento" });
		await expect(policy.getByRole("button", { name: /Origem/ })).toContainText("Todo o saldo: 3% ao mês");
		await shot("diff");
		const submit = row.getByRole("button", { name: "Mesclar instituição" });
		await expect(submit).toBeDisabled();
		await due.getByRole("button", { name: /Destino - Carrefour/ }).click();
		await network.getByRole("button", { name: /Origem - Cartão Carrefour/ }).click();
		await policy.getByRole("button", { name: /Origem - Cartão Carrefour/ }).click();
		await expect(submit).toBeEnabled();
		await shot("resolved");
		await submit.click();
		await expect
			.poll(() => sent)
			.toEqual([
				{
					asAlias: true,
					resolutions: {
						"creditCardRules.workingDueDate": "TARGET",
						"policy:policy-one": "SOURCE",
						"profile.default.cardNetwork": "SOURCE",
					},
					targetId: target,
				},
			]);
	});
