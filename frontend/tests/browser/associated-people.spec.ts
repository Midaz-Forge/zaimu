import { expect, type Page, test } from "@playwright/test";

test.use({ actionTimeout: 20_000 });

const person = (personId: string, name: string, extra = {}) => ({
	accountName: name,
	createdAt: "2026-12-01T00:00:00.000Z",
	debtConnection: null,
	direction: "SENT",
	email: `${personId}@example.com`,
	id: `contact-${personId}`,
	image: null,
	name,
	personId,
	status: "ACCEPTED",
	...extra,
});
const account = (id: string, name: string) => ({
	access: "OWNER",
	assets: [{ assetCode: "BRL", balance: 1000 }],
	createdAt: "2026-01-01",
	id,
	name,
	ownerId: "me",
	type: "CHECKING",
});
const share = {
	contactId: "contact-bia",
	createdAt: "2026-12-02T00:00:00.000Z",
	id: "share-bia",
	ownerEmail: "me@example.com",
	ownerId: "me",
	ownerName: "Eu",
	recipientColor: null,
	recipientEmail: "bia@example.com",
	recipientId: "bia",
	recipientName: "Bia Souza",
	respondedAt: "2026-12-03T00:00:00.000Z",
	revokedAt: null,
	rules: [
		{
			entityId: null,
			entityType: null,
			id: "rule",
			institutionId: null,
			label: null,
			permission: "VIEW",
			resourceType: null,
			scope: "ALL",
			tag: null,
		},
	],
	status: "ACCEPTED",
};
const awaiting = {
	amount: "250",
	candidates: [
		{
			accountId: "checking",
			accountName: "Nubank",
			date: "2026-12-20",
			description: "PIX recebido",
			id: "synced",
		},
	],
	currency: "BRL",
	date: "2026-12-20",
	description: "Fatura do cartão",
	id: "awaiting",
	personImage: null,
	personName: "Ana Lima",
	side: "DESTINATION",
	time: "14:30",
};

async function open(page: Page, baseURL: string | undefined, screen: string) {
	const writes: { body: unknown; method: string; path: string }[] = [];
	let transfers: unknown[] = [awaiting];
	await page.route("**/*", route => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.origin === baseURL) return route.continue();
		if (request.method() !== "GET") {
			writes.push({
				body: request.postData() ? request.postDataJSON() : null,
				method: request.method(),
				path: url.pathname,
			});
			if (url.pathname.endsWith("/contact-transfer")) transfers = [];
			if (request.method() === "PATCH" && url.pathname.startsWith("/shares/contacts/")) {
				const { name } = request.postDataJSON() as { name: string };
				return route.fulfill({ json: person("ana", name) });
			}
			return route.fulfill({
				json: url.pathname.startsWith("/shares/contacts")
					? person("new", "Nova", { status: "PENDING" })
					: {
							amount: "250",
							createdAt: "2026-12-20",
							date: "2026-12-20",
							id: "saved",
							type: "TRANSFER",
						},
			});
		}
		const answers: Record<string, unknown> = {
			"/debts": {
				people: [{ balances: [], events: [], id: "ana-person", name: "Ana Lima" }],
				totals: [],
			},
			"/financial-accounts": [account("checking", "Nubank"), account("savings", "Inter")],
			"/shares": [share],
			"/shares/contacts": [
				person("ana", "Ana Lima"),
				person("bia", "Bia Souza"),
				person("caio", "Caio Reis", { direction: "RECEIVED", status: "PENDING" }),
			],
			"/transactions/contact-transfers": transfers,
			// The detail names nobody: the person comes from the listed row.
			"/transactions/income": {
				amount: "250",
				bookingCurrency: "BRL",
				createdAt: "2026-12-20",
				currency: "BRL",
				date: "2026-12-20",
				debtSplit: {
					mode: "SHARES",
					ownerAmount: 0,
					ownerShares: null,
					participants: [
						{ amount: 250, debtPersonId: "ana-person", debtPersonName: "Ana Lima", shares: 1 },
					],
				},
				destinationFinancialAccountId: "checking",
				id: "income",
				type: "INCOME",
			},
			"/transactions/sent": {
				amount: "250",
				bookingCurrency: "BRL",
				counterpartUserId: "ana",
				createdAt: "2026-12-20",
				currency: "BRL",
				date: "2026-12-20",
				id: "sent",
				linkedByUserId: "me",
				originFinancialAccountId: "checking",
				time: "14:30",
				type: "TRANSFER",
			},
		};
		return route.fulfill({ json: answers[url.pathname.replace(/\/$/, "")] ?? [] });
	});
	await page.goto(`/tests/browser/fixtures/associated-people.html?screen=${screen}`, {
		waitUntil: "domcontentloaded",
	});
	return writes;
}

for (const width of [1280, 390]) {
	test.describe(`associated people at ${width}px`, () => {
		test.beforeEach(({ page }) => page.setViewportSize({ height: 900, width }));
		const shot = async (page: Page, name: string) => {
			await page.waitForTimeout(700);
			await page.screenshot({ path: `/tmp/zaimu-people-${name}-${width}.png` });
		};

		test("lists people, filters by sharing and associates without sharing data", async ({
			baseURL,
			page,
		}) => {
			const writes = await open(page, baseURL, "sharing");
			const people = page.getByRole("list", { name: "Conhecidos" });
			await expect(people.getByText("Caio Reis", { exact: true })).toBeVisible();
			await expect(people.getByText("Dívidas", { exact: true })).toHaveCount(2);
			await expect(people.getByText("Não sincronizadas", { exact: true })).toHaveCount(2);
			await expect(people.getByText("Compartilha com você", { exact: true })).toHaveCount(2);
			await shot(page, "sharing");
			const filter = page.getByRole("combobox");
			await expect(page.getByText("Compartilhamento", { exact: true })).toBeVisible();
			await filter.click();
			await page.getByRole("option", { name: "Eu compartilho" }).click();
			await expect(people.getByText("Bia Souza", { exact: true })).toBeVisible();
			await expect(people.getByText("Ana Lima", { exact: true })).toHaveCount(0);
			await filter.click();
			await page.getByRole("option", { name: "Sem compartilhamento" }).click();
			await expect(people.getByText("Ana Lima", { exact: true })).toBeVisible();
			await expect(people.getByText("Bia Souza", { exact: true })).toHaveCount(0);
			await filter.click();
			await page.getByRole("option", { exact: true, name: "Todos" }).click();
			await page.getByRole("button", { name: "Editar apelido de Ana Lima" }).click();
			const aliasDialog = page.getByRole("dialog", { name: "Editar apelido" });
			await aliasDialog.getByLabel("Apelido").fill("Aninha");
			await shot(page, "alias");
			await aliasDialog.getByRole("button", { name: "Salvar" }).click();
			await expect
				.poll(() => writes[0])
				.toEqual({
					body: { name: "Aninha" },
					method: "PATCH",
					path: "/shares/contacts/contact-ana",
				});
			await page.getByRole("button", { name: "Adicionar conhecido" }).click();
			const dialog = page.getByRole("dialog", { name: "Adicionar conhecido" });
			await dialog.getByPlaceholder("pessoa@exemplo.com").fill("nova@example.com");
			await shot(page, "invite");
			await dialog.getByRole("button", { name: "Enviar convite" }).click();
			await expect
				.poll(() => writes[1])
				.toEqual({
					body: { email: "nova@example.com" },
					method: "POST",
					path: "/shares/contacts",
				});
		});

		test("the notice assigns the transfer to an account and leaves", async ({ baseURL, page }) => {
			const writes = await open(page, baseURL, "notice");
			await expect(page.getByText("1 transferência com Ana Lima")).toBeVisible();
			await expect(page.getByText("1 convite pendente")).toBeVisible();
			await shot(page, "notice");
			await page.getByRole("button", { name: "Associar" }).click();
			const dialog = page.getByRole("dialog", { name: "Transferências de outras pessoas" });
			await expect(dialog.getByRole("button", { name: /PIX recebido · Nubank/ })).toBeVisible();
			await expect(dialog.getByRole("button", { name: "Associar" })).toBeDisabled();
			await shot(page, "assign");
			await dialog.getByRole("combobox").click();
			await page.getByRole("option", { name: /Inter/ }).click();
			await dialog.getByRole("button", { name: "Associar" }).click();
			await expect
				.poll(() => writes)
				.toEqual([
					{
						body: { financialAccountId: "savings" },
						method: "POST",
						path: "/transactions/awaiting/contact-transfer",
					},
				]);
			await expect(page.getByText("1 transferência com Ana Lima")).toHaveCount(0);
		});

		test("a new transfer goes to a person instead of an account", async ({ baseURL, page }) => {
			const writes = await open(page, baseURL, "new");
			await page.locator("#transaction-origin").click();
			await page.getByRole("option", { name: /Nubank/ }).click();
			await page.locator("#transaction-destination").click();
			await expect(page.getByRole("option", { name: /Caio Reis/ })).toHaveCount(0);
			await shot(page, "picker");
			await page.getByRole("option", { name: /Ana Lima/ }).click();
			await page.locator("#transaction-amount").fill("250,00");
			await expect(page.getByText("Ativo de destino")).toHaveCount(0);
			await shot(page, "transfer");
			await page.getByRole("button", { name: "Salvar" }).click();
			await expect.poll(() => writes.length).toBe(1);
			expect(writes[0]).toMatchObject({
				body: { contactUserId: "ana", originFinancialAccountId: "checking", type: "TRANSFER" },
				method: "POST",
				path: "/transactions/",
			});
			expect(writes[0]!.body).not.toHaveProperty("destinationFinancialAccountId");
		});

		test("an income with a debt keeps it when it becomes a transfer from a person", async ({
			baseURL,
			page,
		}) => {
			const writes = await open(page, baseURL, "income");
			const debt = page.getByText("Esta movimentação é de uma dívida");
			await expect(debt).toBeVisible();
			await page.getByText("Transferência", { exact: true }).click();
			await expect(debt).toHaveCount(0);
			await page.getByRole("combobox").filter({ hasText: "Selecione a conta" }).click();
			await page.getByRole("option", { name: /Ana Lima/ }).click();
			await expect(debt).toBeVisible();
			await expect(page.getByText("Forma de divisão")).toBeVisible();
			await debt.scrollIntoViewIfNeeded();
			await shot(page, "income-debt");
			await page.getByRole("button", { name: "Salvar" }).click();
			await expect.poll(() => writes.length).toBe(1);
			expect(writes[0]).toMatchObject({
				body: {
					contactUserId: "ana",
					debtSplit: { participants: [{ debtPersonId: "ana-person" }] },
					destinationFinancialAccountId: "checking",
					type: "TRANSFER",
				},
				method: "PATCH",
			});
		});

		test("a new transfer received from a person may carry a debt", async ({ baseURL, page }) => {
			await open(page, baseURL, "new");
			await page.locator("#transaction-origin").click();
			await page.getByRole("option", { name: /Ana Lima/ }).click();
			await page.locator("#transaction-destination").click();
			await page.getByRole("option", { name: /Nubank/ }).click();
			await page.getByRole("button", { name: /Extras/ }).click();
			await page.getByText("É de uma dívida").click();
			await expect(page.getByText("Forma de divisão")).toBeVisible();
			await shot(page, "new-debt");
		});

		test("editing shows the person and replaces them with an own account", async ({ baseURL, page }) => {
			const writes = await open(page, baseURL, "edit");
			const destination = page.getByRole("combobox").filter({ hasText: "Ana Lima" });
			await expect(destination).toBeVisible();
			await shot(page, "edit");
			await destination.click();
			await page.getByRole("option", { name: /Inter/ }).click();
			await page.getByRole("button", { name: "Salvar" }).click();
			await expect.poll(() => writes.length).toBe(1);
			expect(writes[0]).toMatchObject({
				body: {
					contactUserId: null,
					destinationFinancialAccountId: "savings",
					originFinancialAccountId: "checking",
				},
				method: "PATCH",
			});
		});
	});
}
