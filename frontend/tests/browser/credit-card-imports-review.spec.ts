import { expect, type Page, test } from "@playwright/test";

const summaries = [
	{ dueDate: "2026-06-22", id: "june", pendingItemCount: 1 },
	{ dueDate: "2026-01-20", id: "january", pendingItemCount: 2 },
].map(item => ({
	...item,
	creditCardId: "card",
	fileName: `Sincronização bancária ${item.dueDate}`,
	statementDate: item.dueDate,
}));

/** Discards the expanded import of the review. */
async function discard(page: Page) {
	await page.getByRole("button", { name: /^Descartar( lote)?$/ }).click();
	await page.getByRole("button", { name: "Excluir lote" }).click();
}

for (const width of [1280, 390]) {
	test(`discarding every card import but one keeps the last one reviewable at ${width}px`, async ({
		baseURL,
		page,
	}) => {
		await page.setViewportSize({ height: 900, width });
		let pending = [...summaries];
		let holdDeletes = false;
		const heldDeletes: Array<() => void> = [];
		await page.route("**/*", async route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.origin === baseURL) return route.continue();
			const id = summaries.find(item => url.pathname.endsWith(`/credit-card-imports/${item.id}`))?.id;
			if (id && request.method() === "DELETE") {
				if (holdDeletes) await new Promise<void>(resolve => heldDeletes.push(resolve));
				pending = pending.filter(item => item.id !== id);
				return route.fulfill({ json: { success: true } });
			}
			if (id) {
				const found = pending.find(item => item.id === id);
				return found
					? route.fulfill({ json: { ...found, hasMore: false, items: [], nextCursor: null } })
					: route.fulfill({ json: { error: "Importação não encontrada." }, status: 404 });
			}
			return route.fulfill({
				json: url.pathname.includes("/credit-card-imports") ? pending : [],
			});
		});
		const open = () =>
			page.goto("/tests/browser/fixtures/credit-card-imports-review.html", {
				waitUntil: "domcontentloaded",
			});
		const review = page.getByRole("dialog", { name: "Revisar importações do cartão" });

		await open();
		await expect(review.getByText("2 importações aguardando revisão.")).toBeVisible();
		// The import the review was opened with is the one discarded.
		await discard(page);
		await expect(review.getByRole("button", { name: /Jun\/26/ })).toHaveCount(0);
		await expect(review.getByText("1 importação aguardando revisão.")).toBeVisible();
		await expect(page.getByText("Não foi possível carregar a importação")).toHaveCount(0);
		await page.waitForTimeout(700);
		await page.screenshot({ path: `/tmp/zaimu-card-imports-last-${width}.png` });
		await review.getByRole("button", { name: /Jan\/26/ }).click();
		await expect(review.getByRole("button", { name: /^Descartar( lote)?$/ })).toBeEnabled();
		await page.waitForTimeout(400);
		await page.screenshot({ path: `/tmp/zaimu-card-imports-last-expanded-${width}.png` });
		await discard(page);
		await expect(page.getByRole("dialog")).toHaveCount(0);

		// Both discards in flight at once: the review closes once neither is left.
		pending = [...summaries];
		holdDeletes = true;
		await open();
		await discard(page);
		await review.getByRole("button", { name: /Jan\/26/ }).click();
		await discard(page);
		await expect.poll(() => heldDeletes.length).toBe(2);
		await expect(review).toBeVisible();
		for (const release of heldDeletes) release();
		await expect(page.getByRole("dialog")).toHaveCount(0);
	});
}

for (const width of [1280, 390]) {
	test(`an anticipation absorbed by a refund is settled only through it at ${width}px`, async ({
		baseURL,
		page,
	}) => {
		await page.setViewportSize({ height: 900, width });
		const base = {
			createdAt: "2026-06-10",
			currentInstallment: 1,
			duplicates: [],
			installments: 3,
			isSelected: true,
			purchaseDate: "2026-06-10",
			tags: [],
			taxes: [],
			updatedAt: "2026-06-10",
		};
		const items = [
			{
				...base,
				description: "Loja Exemplo",
				id: "refund",
				installmentAmount: -250,
				installments: 1,
				refundReview: {
					anticipate: true,
					anticipationItemId: "anticipation",
					purchaseId: "original",
				},
				syncPendencies: ["REFUND"],
				totalAmount: -250,
			},
			{
				...base,
				absorbedByRefundId: "refund",
				description: "Loja Exemplo [[anticipated:2:10000;3:10000]]",
				id: "anticipation",
				installmentAmount: 200,
				syncPendencies: ["LINKED_TO_REFUND"],
				totalAmount: 300,
			},
		];
		await page.route("**/*", route => {
			const url = new URL(route.request().url());
			if (url.origin === baseURL) return route.continue();
			if (url.pathname.endsWith("/credit-card-imports/june"))
				return route.fulfill({
					json: { ...summaries[0], hasMore: false, items, nextCursor: null, pendingItemCount: 2 },
				});
			return route.fulfill({
				json: url.pathname.includes("/credit-card-imports") ? [summaries[0]] : [],
			});
		});
		await page.goto("/tests/browser/fixtures/credit-card-imports-review.html", {
			waitUntil: "domcontentloaded",
		});
		await expect(page.getByText(/aprove o reembolso vinculado/i)).toBeVisible();
		await expect(page.getByRole("button", { exact: true, name: "Editar" })).toBeDisabled();
		// The refund comes first and stays actionable; the anticipation does not.
		for (const name of ["Aprovar", "Descartar item"]) {
			await expect(page.getByRole("button", { exact: true, name }).first()).toBeEnabled();
			await expect(page.getByRole("button", { exact: true, name }).last()).toBeDisabled();
		}
		await page.waitForTimeout(500);
		await page.screenshot({ path: `/tmp/zaimu-absorbed-anticipation-${width}.png` });
	});
}

for (const width of [1280, 390]) {
	test(`a purchase older than six months is suggested only for confirmation at ${width}px`, async ({
		baseURL,
		page,
	}) => {
		await page.setViewportSize({ height: 900, width });
		const item = {
			createdAt: "2026-12-10",
			currentInstallment: 1,
			description: "AMAZON BR SAO PAULO BRA",
			duplicates: [],
			id: "refund",
			installmentAmount: -100,
			installments: 1,
			isSelected: true,
			purchaseDate: "2026-12-24",
			refundReview: null,
			storeName: null,
			syncPendencies: ["REFUND"],
			tags: [],
			taxes: [],
			totalAmount: -100,
			updatedAt: "2026-12-10",
		};
		const sources = [
			{
				description: "Compra antiga",
				id: "old",
				installments: 1,
				purchaseDate: "2026-04-10",
				refundableAmount: 100,
				storeItemIds: ["refund"],
				storeName: "Amazon",
				totalAmount: 100,
			},
			{
				description: "Compra recente",
				id: "recent",
				installments: 1,
				purchaseDate: "2026-11-10",
				refundableAmount: 50,
				storeItemIds: ["refund"],
				storeName: "Amazon",
				totalAmount: 50,
			},
		];
		await page.route("**/*", route => {
			const url = new URL(route.request().url());
			if (url.origin === baseURL) return route.continue();
			if (url.pathname.endsWith("/credit-card-imports/june/refund-sources"))
				return route.fulfill({ json: sources });
			if (url.pathname.endsWith("/credit-card-imports/june"))
				return route.fulfill({
					json: {
						...summaries[0],
						hasMore: false,
						items: [item],
						nextCursor: null,
						pendingItemCount: 1,
					},
				});
			if (url.pathname.endsWith("/credit-cards/card/book"))
				return route.fulfill({
					json: {
						card: {
							currency: "BRL",
							dueDay: 20,
							id: "card",
							installmentRemainderOnFirst: false,
							statementDay: 10,
						},
						charges: [],
						installments: [],
						purchases: [],
						refunds: [],
						statements: [],
					},
				});
			return route.fulfill({
				json: url.pathname.includes("/credit-card-imports") ? [summaries[0]] : [],
			});
		});
		await page.goto("/tests/browser/fixtures/credit-card-imports-review.html", {
			waitUntil: "domcontentloaded",
		});
		await page.getByRole("button", { exact: true, name: "Revisar reembolso" }).click();
		const dialog = page.getByRole("dialog", { name: "Revisar reembolso importado" });
		await expect(
			dialog.getByText("Compra de mais de seis meses atrás sugerida: Compra antiga (10/04/2026)."),
		).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Salvar" })).toBeDisabled();
		await page.waitForTimeout(400);
		await page.screenshot({ path: `/tmp/zaimu-refund-confirmation-${width}.png` });
		await dialog.getByRole("combobox").filter({ hasText: "Busque a compra original" }).click();
		await page.getByRole("option", { name: /Compra antiga/ }).click();
		await expect(dialog.getByText(/mais de seis meses atrás sugerida/)).toHaveCount(0);
		await expect(dialog.getByRole("button", { name: "Salvar" })).toBeEnabled();
		await page.waitForTimeout(400);
		await page.screenshot({ path: `/tmp/zaimu-refund-confirmed-${width}.png` });
	});
}

for (const width of [1280, 390]) {
	test(`an institution refund rule stays fixed in the imported refund review at ${width}px`, async ({
		baseURL,
		page,
	}) => {
		await page.setViewportSize({ height: 900, width });
		const item = {
			createdAt: "2026-01-01",
			currentInstallment: 1,
			description: "Loja",
			duplicates: [],
			id: "refund",
			installmentAmount: -300,
			installments: 1,
			isSelected: true,
			purchaseDate: "2026-01-01",
			refundReview: null,
			storeName: "Loja",
			syncPendencies: ["REFUND"],
			tags: [],
			taxes: [],
			totalAmount: -300,
			updatedAt: "2026-01-01",
		};
		const sources = [
			{
				description: "Loja",
				id: "purchase",
				installmentAmountsCents: [10000, 10000, 10000],
				installments: 3,
				purchaseDate: "2025-12-01",
				refundableAmount: 300,
				storeItemIds: ["refund"],
				storeName: "Loja",
				totalAmount: 300,
			},
		];
		const book = {
			card: {
				currency: "BRL",
				dueDay: 20,
				id: "card",
				ignoreStatementsBefore: null,
				installmentRemainderOnFirst: false,
				institutionId: "bank",
				laterStatementRefundPolicy: "KEEP_INSTALLMENTS",
				sameStatementRefundPolicy: null,
				statementDay: 10,
				userId: "user",
			},
			charges: [],
			installments: [
				{
					amountCents: 10000,
					hasImportedAmount: false,
					id: "installment-1",
					number: 1,
					occurrenceDate: "2025-12-01",
					purchaseId: "purchase",
					settledByPurchaseId: null,
					statementId: "december",
				},
				{
					amountCents: 10000,
					hasImportedAmount: false,
					id: "installment-2",
					number: 2,
					occurrenceDate: "2026-01-01",
					purchaseId: "purchase",
					settledByPurchaseId: null,
					statementId: "january",
				},
				{
					amountCents: 10000,
					hasImportedAmount: false,
					id: "installment-3",
					number: 3,
					occurrenceDate: "2026-02-01",
					purchaseId: "purchase",
					settledByPurchaseId: null,
					statementId: "february",
				},
			],
			payments: [],
			purchases: [
				{
					bookingCurrency: "BRL",
					creditCardId: "card",
					description: "Loja",
					id: "purchase",
					installmentAmountsCents: [10000, 10000, 10000],
					purchaseDate: "2025-12-01",
					totalAmountCents: 30000,
				},
			],
			refunds: [],
			statements: [
				{
					creditCardId: "card",
					dueDate: "2025-12-20",
					id: "december",
					isFullySynced: false,
					isPaid: false,
					paidAmount: 0,
					statementDate: "2025-12-10",
					totalAmount: 100,
				},
				{
					creditCardId: "card",
					dueDate: "2026-01-20",
					id: "january",
					isFullySynced: false,
					isPaid: false,
					paidAmount: 0,
					statementDate: "2026-01-10",
					totalAmount: 100,
				},
				{
					creditCardId: "card",
					dueDate: "2026-02-20",
					id: "february",
					isFullySynced: false,
					isPaid: false,
					paidAmount: 0,
					statementDate: "2026-02-10",
					totalAmount: 100,
				},
			],
		};
		await page.route("**/*", route => {
			const url = new URL(route.request().url());
			if (url.origin === baseURL) return route.continue();
			if (url.pathname.endsWith("/credit-card-imports/june/refund-sources"))
				return route.fulfill({ json: sources });
			if (url.pathname.endsWith("/credit-cards/card/book")) return route.fulfill({ json: book });
			if (url.pathname.endsWith("/credit-card-imports/june"))
				return route.fulfill({
					json: {
						...summaries[0],
						hasMore: false,
						items: [item],
						nextCursor: null,
						pendingItemCount: 1,
					},
				});
			return route.fulfill({
				json: url.pathname.includes("/credit-card-imports") ? [summaries[0]] : [],
			});
		});
		await page.goto("/tests/browser/fixtures/credit-card-imports-review.html", {
			waitUntil: "domcontentloaded",
		});
		await page.getByRole("button", { exact: true, name: "Revisar reembolso" }).click();
		const dialog = page.getByRole("dialog", { name: "Revisar reembolso importado" });
		const policy = dialog.getByRole("combobox", { exact: true, name: "Parcelas futuras" });
		await expect(policy).toHaveCount(0);
		await expect(dialog.getByText("Regra da instituição para reembolso em outra fatura.")).toBeVisible();
		await page.waitForTimeout(400);
		await page.screenshot({ path: `/tmp/zaimu-refund-institution-rule-${width}.png` });
	});
}

for (const width of [1280, 390]) {
	test(`a refund already on the card is offered as registered and only linked at ${width}px`, async ({
		baseURL,
		page,
	}) => {
		await page.setViewportSize({ height: 900, width });
		const item = {
			createdAt: "2026-06-05",
			currentInstallment: 1,
			description: "ZP *OLX VENDEDOR",
			duplicates: [],
			id: "refund",
			installmentAmount: -2375.77,
			installments: 1,
			isSelected: true,
			purchaseDate: "2026-06-05",
			refundReview: null,
			storeName: null,
			syncPendencies: ["REFUND"],
			tags: [],
			taxes: [],
			totalAmount: -2375.77,
			updatedAt: "2026-06-05",
		};
		const source = {
			installments: 10,
			purchaseDate: "2026-05-29",
			refundableAmount: 2375.77,
			registeredItemIds: [] as string[],
			storeItemIds: [] as string[],
			totalAmount: 2375.77,
		};
		const sources = [
			{
				...source,
				description: "Celular",
				id: "phone",
				registeredItemIds: ["refund"],
				storeItemIds: ["refund"],
				storeName: "OLX",
			},
			{ ...source, description: "Compra de outra loja", id: "other", storeName: "Amazon" },
		];
		await page.route("**/*", route => {
			const url = new URL(route.request().url());
			if (url.origin === baseURL) return route.continue();
			if (url.pathname.endsWith("/credit-card-imports/june/refund-sources"))
				return route.fulfill({ json: sources });
			if (url.pathname.endsWith("/credit-card-imports/june"))
				return route.fulfill({
					json: { ...summaries[0], hasMore: false, items: [item], nextCursor: null },
				});
			if (url.pathname.endsWith("/credit-cards/card/book"))
				return route.fulfill({
					json: {
						card: { currency: "BRL", dueDay: 20, id: "card", statementDay: 10 },
						charges: [],
						installments: [],
						purchases: [],
						refunds: [],
						statements: [],
					},
				});
			return route.fulfill({
				json: url.pathname.includes("/credit-card-imports") ? [summaries[0]] : [],
			});
		});
		await page.goto("/tests/browser/fixtures/credit-card-imports-review.html", {
			waitUntil: "domcontentloaded",
		});
		await page.getByRole("button", { exact: true, name: "Revisar reembolso" }).click();
		const dialog = page.getByRole("dialog", { name: "Revisar reembolso importado" });
		await expect(dialog.getByText(/Este reembolso já está lançado na compra/)).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Salvar" })).toBeEnabled();
		await page.waitForTimeout(400);
		await page.screenshot({ path: `/tmp/zaimu-refund-registered-${width}.png` });
		await dialog.getByRole("combobox").filter({ hasText: "Celular" }).click();
		await expect(page.getByRole("option", { name: /Celular.*reembolso já lançado/ })).toBeVisible();
		await expect(page.getByRole("option", { name: /outra loja/ })).toHaveCount(0);
	});
}

for (const width of [1280, 390]) {
	test(`a statement charge can be associated as a fee of a pending purchase at ${width}px`, async ({
		baseURL,
		page,
	}, testInfo) => {
		await page.setViewportSize({ height: 900, width });
		const base = {
			createdAt: "2026-03-31",
			currentInstallment: 1,
			duplicates: [],
			installments: 1,
			isSelected: true,
			metadataMissing: [],
			reconciledCreditPurchaseId: null,
			storeName: null,
			taxes: [],
			updatedAt: "2026-03-31",
		};
		const fee = {
			...base,
			description: "IOF de compra internacional",
			id: "fee",
			installmentAmount: 1.34,
			isStatementCharge: true,
			purchaseDate: "2026-03-31",
			tags: ["Tarifas"],
			time: "03:19:00",
			totalAmount: 1.34,
		};
		const purchase = {
			...base,
			createdAt: "2026-03-30",
			description: "Stary Pte. Ltd.",
			id: "purchase",
			installmentAmount: 38.39,
			isStatementCharge: false,
			purchaseDate: "2026-03-30",
			tags: ["Lazer"],
			time: "17:36:00",
			totalAmount: 38.39,
			updatedAt: "2026-03-30",
		};
		let saved: Record<string, unknown> | undefined;
		await page.route("**/*", async route => {
			const request = route.request();
			const url = new URL(request.url());
			if (url.origin === baseURL) return route.continue();
			if (
				url.pathname.endsWith("/credit-card-imports/june/items/fee") &&
				request.method() === "PATCH"
			) {
				saved = request.postDataJSON() as Record<string, unknown>;
				return route.fulfill({
					json: {
						dueDate: "2026-05-04",
						finished: false,
						items: [
							{
								...purchase,
								installmentAmount: 39.73,
								taxes: [{ amount: 1.34, name: "IOF de compra internacional" }],
								totalAmount: 39.73,
							},
						],
						pendingItemCount: 1,
						removedItemIds: ["fee"],
						statementDate: "2026-04-10",
					},
				});
			}
			if (url.pathname.endsWith("/credit-card-imports/june/tax-sources"))
				return route.fulfill({ json: [] });
			if (url.pathname.endsWith("/credit-card-imports/june"))
				return route.fulfill({
					json: {
						...summaries[0],
						hasMore: false,
						items: [fee, purchase],
						nextCursor: null,
						pendingItemCount: 2,
					},
				});
			return route.fulfill({
				json: url.pathname.includes("/credit-card-imports") ? [summaries[0]] : [],
			});
		});
		await page.goto("/tests/browser/fixtures/credit-card-imports-review.html", {
			waitUntil: "domcontentloaded",
		});
		await page.getByRole("button", { exact: true, name: "Editar" }).first().click();
		const dialog = page.getByRole("dialog", { name: "Editar compra importada" });
		const charge = dialog.getByRole("checkbox", { name: /Encargos da fatura/ });
		await expect(charge).toBeChecked();
		const select = dialog.getByRole("combobox", { name: "Associar imposto a uma compra" });
		await expect(select).toBeVisible();
		await page.waitForTimeout(400);
		await page.screenshot({ path: testInfo.outputPath(`statement-charge-edit-${width}.png`) });
		await select.click();
		await page.getByRole("option", { name: /Stary Pte\. Ltd\./ }).click();
		await expect(charge).not.toBeChecked();
		await page.waitForTimeout(400);
		await page.screenshot({ path: testInfo.outputPath(`statement-charge-associated-${width}.png`) });
		await dialog.getByRole("button", { name: "Salvar" }).click();
		await expect(dialog).toHaveCount(0);
		await expect(page.getByText("IOF de compra internacional: R$ 1,34")).toBeVisible();
		expect(saved).toMatchObject({ isStatementCharge: false, taxPurchaseItemId: "purchase" });
	});
}
