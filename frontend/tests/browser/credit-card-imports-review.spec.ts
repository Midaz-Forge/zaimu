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
