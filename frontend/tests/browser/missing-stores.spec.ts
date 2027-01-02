import { expect, type Page, test } from "@playwright/test";

const session = {
	session: { expiresAt: "2099-01-01T00:00:00Z", id: "test-session", userId: "owner" },
	user: {
		createdAt: "2026-01-01",
		email: "owner@example.test",
		emailVerified: true,
		id: "owner",
		name: "Owner",
		updatedAt: "2026-01-01",
	},
};
const group = (key: string, description: string, purchases: number, suggestion: object | null = null) => ({
	aiEligible: true,
	description,
	key,
	lastDate: "2026-11-10",
	purchases,
	suggestion,
});
const normalize = (text: string) =>
	text
		.normalize("NFKD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase()
		.replace(/\s+/g, " ")
		.trim();
const compact = (text: string) => normalize(text).replace(/[^a-z0-9]/g, "");

/** Runs the whole flow in one viewport: resizing remounts the shell and would drop the AI state. */
async function runFlow(page: Page, baseURL: string, viewport: "desktop" | "mobile") {
	await page.routeWebSocket("**", socket => socket.close());
	const errors: string[] = [];
	page.on("pageerror", error => errors.push(error.message));
	let groups = [
		group("mercadolivre*mercadol", "Mercadolivre*Mercadol", 19, {
			source: "MARKETPLACE",
			storeName: "Mercado Livre",
		}),
		group("menor preco", "Menor Preco", 1, { source: "HISTORY", storeName: "Menor Preço" }),
		group("stm games br", "Stm Games Br", 4),
		group("diversos", "Diversos", 2),
		{ ...group("ifd*marben", "Ifd*Marben Servicos de", 2), aiEligible: false },
		{ ...group("ifd*57.377.537 wirley", "Ifd*57.377.537 Wirley", 7), aiEligible: false },
		group("cobasi", "Cobasi", 3, { source: "CATALOG", storeName: "Cobasi" }),
		group("pag*cobasi", "Pag*Cobasi", 2, { source: "CATALOG", storeName: "Cobasi" }),
	];
	let rules: { description: string; id: string; position: string; storeName: string | null }[] = [];
	const saved: unknown[] = [];
	const asked: unknown[] = [];
	await page.route("**/*", async route => {
		const request = route.request();
		const url = new URL(request.url());
		const path = url.pathname.replace(/^\/api(?=\/)/, "");
		if (url.origin === baseURL) return route.continue();
		if (!["fetch", "xhr"].includes(request.resourceType())) return route.abort();
		let data: unknown = [];
		if (path.includes("/auth/get-session")) data = session;
		else if (path.replace(/\/$/, "") === "/stores")
			data = {
				hasMore: false,
				items: [{ id: "ifood", name: "iFood", tags: [] }],
				nextCursor: null,
			};
		else if (path === "/bank-sync/countries") data = { countries: ["BR"] };
		else if (path === "/country-preferences") data = { preferredCountry: "BR" };
		else if (path === "/bank-sync/") data = { connections: [], country: "BR", providers: [] };
		else if (path === "/yield-calendar")
			data = {
				countries: [{ code: "BR", currencies: ["BRL"], holidays: [], name: "Brasil" }],
				coverage: [],
			};
		else if (path === "/ai/settings") data = { available: true, consentAt: "2026-01-01", enabled: true };
		else if (path === "/ai/suggest-stores") {
			asked.push(request.postDataJSON());
			data = { suggestions: [{ isNew: true, key: "stm games br", storeName: "Steam" }] };
		} else if (path === "/bank-sync/stores") data = { groups, rules };
		else if (path === "/bank-sync/stores/rules") {
			const body = request.postDataJSON() as {
				description: string;
				pattern?: boolean;
				position?: string;
				storeName: string | null;
			};
			saved.push(body);
			const position =
				body.position ??
				(body.storeName === null
					? "EXACT"
					: normalize(body.description) === normalize(body.storeName)
						? "EXACT"
						: compact(body.description).startsWith(compact(body.storeName))
							? "STARTS"
							: compact(body.description).endsWith(compact(body.storeName))
								? "ENDS"
								: "CONTAINS");
			const named = body.position === undefined && body.storeName !== null && position !== "CONTAINS";
			const pattern = named ? (body.storeName ?? body.description) : body.description;
			const covered = (item: { description: string }) => {
				const key = normalize(item.description);
				if (position === "EXACT") return key === normalize(pattern);
				if (position === "STARTS") return compact(key).startsWith(compact(pattern));
				if (position === "ENDS") return compact(key).endsWith(compact(pattern));
				return compact(key).includes(compact(pattern));
			};
			const purchases = groups.filter(covered).reduce((total, item) => total + item.purchases, 0);
			groups = groups.filter(item => !covered(item));
			rules = [
				...rules,
				{
					...body,
					id: `rule-${rules.length}`,
					position,
				},
			];
			data = { id: "rule", purchases, suggested: body.pattern === true };
		} else if (path.startsWith("/bank-sync/stores/rules/")) {
			rules = rules.filter(rule => !path.endsWith(rule.id));
			data = { success: true };
		}
		return route.fulfill({
			contentType: "application/json",
			headers: { "access-control-allow-credentials": "true", "access-control-allow-origin": baseURL },
			json: data,
		});
	});
	const shots = process.env.SCREENSHOT_DIR;
	const shoot = (name: string) =>
		shots ? page.screenshot({ fullPage: true, path: `${shots}/${name}-${viewport}.png` }) : undefined;
	await page.goto("/bank-sync/stores");
	const groupList = page.getByRole("list", { name: "Lojas não identificadas" });
	const row = (text: string) => groupList.getByRole("listitem").filter({ hasText: text });
	await expect(row("Mercadolivre*Mercadol")).toContainText("19 compras");
	// The row says how far the rule goes before it is created.
	await expect(row("Menor Preco")).toContainText(
		"A regra vale quando a descrição é exatamente “Menor Preço”.",
	);
	await expect(row("Mercadolivre*Mercadol")).toContainText(
		"A regra vale quando a descrição é exatamente “Mercadolivre*Mercadol”.",
	);
	await expect(row("Diversos")).toContainText("Escolha a loja para criar a regra.");
	// Descriptions pointing to the same store share one card and one rule.
	const cobasi = groupList.getByRole("listitem").filter({ hasText: "Cobasi" });
	await expect(cobasi).toHaveCount(1);
	await expect(cobasi).toContainText("Cobasi");
	await expect(cobasi).toContainText("Pag*Cobasi");
	await expect(cobasi).toContainText("termina com “Cobasi”");
	await expect(cobasi.getByText("Coberta")).toHaveCount(2);
	// Nothing suggested: there is nothing to accept yet.
	await expect(row("Diversos").getByRole("button", { name: "Aceitar" })).toBeDisabled();
	await shoot("list");

	// One rule for a beginning the user noticed, already suggested to everybody.
	await page.getByRole("button", { name: "Criar regra" }).click();
	const form = page.getByRole("dialog", { name: "Criar regra por padrão" });
	const create = form.getByRole("button", { name: "Criar regra" });
	await form.getByLabel("Padrão da descrição").fill("Pag*");
	await expect(form).toContainText("Amplo demais");
	await form.getByLabel("Padrão da descrição").fill("Ifd*");
	await expect(form).toContainText("9 compras sem loja: Ifd*Marben Servicos de, Ifd*57.377.537 Wirley.");
	// The position is shared by store and tax rules; the default matches anywhere.
	await form.getByRole("combobox", { name: "Posição" }).click();
	await page.getByRole("option", { name: "No final" }).click();
	await expect(form).toContainText("Nenhuma compra sem loja casa com esse padrão.");
	await form.getByRole("combobox", { name: "Posição" }).click();
	await page.getByRole("option", { name: "Em qualquer posição" }).click();
	await expect(create).toBeDisabled();
	await form.getByRole("button", { name: "Selecionar loja" }).click();
	await page.getByRole("button", { name: "iFood" }).click();
	await shoot("pattern");
	await create.click();
	await expect(row("Ifd*Marben")).toHaveCount(0);
	expect(saved.splice(0)).toEqual([
		{ description: "Ifd*", pattern: true, position: "CONTAINS", storeName: "iFood" },
	]);
	await expect(form).toBeHidden();

	await page.getByRole("button", { name: "Sugerir com IA" }).click();
	await expect(row("Stm Games Br")).toContainText("Steam");
	await expect(row("Stm Games Br")).toContainText("Loja nova");
	expect(asked).toEqual([{ keys: ["stm games br", "diversos"] }]);
	await expect(page.getByRole("button", { name: "Sugerir com IA" })).toHaveCount(0);
	await shoot("ai");

	await row("Mercadolivre*Mercadol").getByRole("button", { name: "Aceitar" }).click();
	await expect(row("Mercadolivre*Mercadol").getByRole("button", { name: "Aceitar" })).toHaveCount(0);
	await row("Stm Games Br").getByRole("button", { name: "Aceitar" }).click();
	await row("Diversos").getByRole("button", { name: "Ignorar" }).click();
	await cobasi.getByRole("button", { name: "Aceitar" }).click();
	await expect(groupList.getByRole("listitem").filter({ hasText: "Cobasi" })).toHaveCount(0);
	await expect(page.getByText("5 regras")).toBeVisible();
	expect(saved).toEqual([
		{
			description: "Mercadolivre*Mercadol",
			position: "EXACT",
			storeName: "Mercado Livre",
		},
		{ description: "Stm Games Br", position: "EXACT", storeName: "Steam" },
		{ description: "Diversos", storeName: null },
		{ description: "Cobasi", position: "ENDS", storeName: "Cobasi" },
	]);
	await page
		.locator("section")
		.filter({ hasText: "Regras criadas" })
		.getByRole("button", { name: "Expandir" })
		.click();
	await shoot("rules");
	// Removing a rule keeps what the purchases received; the ignored description stays hidden under its rule.
	await page.getByRole("button", { name: "Excluir regra de Mercadolivre*Mercadol" }).click();
	await page
		.getByRole("button", { name: "Excluir esta regra? As compras já preenchidas mantêm a loja." })
		.click();
	await expect(row("Diversos")).toHaveCount(0);
	await row("Menor Preco").getByRole("button", { name: "Aceitar" }).click();
	await expect(page.getByText("Nada a identificar")).toBeVisible();
	await expect(page.getByText("É exatamente “Menor Preço”")).toBeVisible();
	await shoot("empty");
	expect(errors).toEqual([]);
}

test.describe("missing stores on desktop", () => {
	test.use({ viewport: { height: 900, width: 1280 } });
	test("accept, ignore, AI suggestion and rule removal", async ({ baseURL, page }) => {
		await runFlow(page, baseURL!, "desktop");
	});
});

test.describe("missing stores on mobile", () => {
	test.use({ viewport: { height: 844, width: 390 } });
	test("accept, ignore, AI suggestion and rule removal", async ({ baseURL, page }) => {
		await runFlow(page, baseURL!, "mobile");
	});
});

test("the position options follow where the pattern literally matches", async ({ baseURL, page }) => {
	await page.routeWebSocket("**", socket => socket.close());
	await page.route("**/*", async route => {
		const request = route.request();
		const url = new URL(request.url());
		const path = url.pathname.replace(/^\/api(?=\/)/, "").replace(/\/$/, "");
		if (url.origin === baseURL) return route.continue();
		if (!["fetch", "xhr"].includes(request.resourceType())) return route.abort();
		let data: unknown = [];
		if (path.includes("/auth/get-session")) data = session;
		else if (path === "/stores")
			data = {
				hasMore: false,
				items: [{ id: "steam", name: "Steam", tags: [] }],
				nextCursor: null,
			};
		else if (path === "/bank-sync/countries") data = { countries: ["BR"] };
		else if (path === "/country-preferences") data = { preferredCountry: "BR" };
		else if (path === "/bank-sync") data = { connections: [], country: "BR", providers: [] };
		else if (path === "/ai/settings") data = { available: false, consentAt: null, enabled: false };
		else if (path === "/bank-sync/stores")
			data = {
				groups: [group("pag*steam", "Pag*Steam", 3, { source: "CATALOG", storeName: "Steam" })],
				rules: [],
			};
		return route.fulfill({
			contentType: "application/json",
			headers: { "access-control-allow-credentials": "true", "access-control-allow-origin": baseURL },
			json: data,
		});
	});
	await page.goto("/bank-sync/stores");
	const card = page
		.getByRole("list", { name: "Lojas não identificadas" })
		.getByRole("listitem")
		.filter({ hasText: "Pag*Steam" });
	await expect(card).toContainText("termina com “Steam”");
	await expect(card.getByRole("combobox", { name: "Posição" })).toContainText("No final");
	await card.getByRole("combobox", { name: "Posição" }).click();
	await expect(page.getByRole("option", { name: "No começo" })).toHaveCount(0);
	await expect(page.getByRole("option", { name: "Exato" })).toHaveCount(0);
	await expect(page.getByRole("option", { name: "No final" })).toBeVisible();
	await expect(page.getByRole("option", { name: "Em qualquer posição" })).toBeVisible();
	await page.getByRole("option", { name: "Em qualquer posição" }).click();
	// Typing the whole description makes the exact match and the beginning available.
	await card.getByLabel("Padrão da descrição").fill("Pag*Steam");
	await card.getByRole("combobox", { name: "Posição" }).click();
	await expect(page.getByRole("option", { name: "Exato" })).toBeVisible();
	await expect(page.getByRole("option", { name: "No começo" })).toBeVisible();
});

for (const [viewport, size] of [
	["desktop", { height: 900, width: 1280 }],
	["mobile", { height: 844, width: 390 }],
] as const)
	test(`the admin lists the shared rules, approves a pattern and removes it on ${viewport}`, async ({
		baseURL,
		page,
	}) => {
		await page.setViewportSize(size);
		await page.routeWebSocket("**", socket => socket.close());
		let proposals: object[] = [
			{
				authorId: "someone",
				authorName: "Pessoa",
				baseVersion: 1,
				createdAt: "2026-12-30",
				currentTags: [],
				id: "proposal",
				kind: "PATTERN",
				name: "Rappi",
				payload: { pattern: "rpp*", position: "STARTS" },
				reason: null,
				reviewedAt: null,
				status: "PENDING",
				storeId: "rappi",
				targetName: null,
				version: 1,
			},
		];
		let patterns = [{ pattern: "ifd*", position: "STARTS", storeName: "iFood", system: true }];
		const removed: (string | null)[] = [];
		await page.route("**/*", async route => {
			const request = route.request();
			const url = new URL(request.url());
			const path = url.pathname.replace(/^\/api(?=\/)/, "").replace(/\/$/, "");
			if (url.origin === baseURL!) return route.continue();
			if (!["fetch", "xhr"].includes(request.resourceType())) return route.abort();
			let data: unknown = [];
			if (path.includes("/auth/get-session"))
				data = { ...session, user: { ...session.user, role: "ADMIN" } };
			else if (path.endsWith("/admin/access")) data = { role: "ADMIN" };
			else if (path === "/country-preferences") data = { preferredCountry: "BR" };
			else if (path === "/bank-sync") data = { connections: [], country: "BR", providers: [] };
			else if (path === "/bank-sync/countries") data = { countries: ["BR"] };
			else if (path === "/yield-calendar") data = { countries: [], coverage: [] };
			else if (path === "/stores") data = { hasMore: false, items: [], nextCursor: null };
			else if (path === "/stores/review/proposals") data = proposals;
			else if (path === "/stores/review/proposals/proposal") {
				proposals = [];
				patterns = [
					...patterns,
					{ pattern: "rpp*", position: "STARTS", storeName: "Rappi", system: false },
				];
				data = { id: "proposal", status: "APPROVED" };
			} else if (path === "/stores/patterns" && request.method() === "DELETE") {
				removed.push(url.searchParams.get("pattern"));
				patterns = patterns.filter(item => item.system);
				data = { success: true };
			} else if (path === "/stores/patterns") data = patterns;
			return route.fulfill({
				contentType: "application/json",
				headers: {
					"access-control-allow-credentials": "true",
					"access-control-allow-origin": baseURL!,
				},
				json: data,
			});
		});
		await page.goto("/admin/stores");
		await page.getByText("1 sugestão pendente").click();
		await expect(page.getByText("Compras cuja descrição começa com “rpp*” são Rappi")).toBeVisible();
		await page.getByText("1 regra", { exact: true }).click();
		await expect(page.getByRole("article").filter({ hasText: "ifd*" })).toContainText("Do sistema");
		await page.getByRole("button", { name: "Aprovar" }).click();
		const approved = page.getByRole("article").filter({ hasText: "Começa com “rpp*”" });
		await expect(approved).toBeVisible();
		if (process.env.SCREENSHOT_DIR)
			await page.screenshot({
				fullPage: true,
				path: `${process.env.SCREENSHOT_DIR}/admin-${viewport}.png`,
			});
		await approved.getByRole("button", { name: "Excluir regra rpp*" }).click();
		await page.getByRole("button", { name: /^Excluir esta regra/ }).click();
		await expect(approved).toHaveCount(0);
		expect(removed).toEqual(["rpp*"]);
	});
