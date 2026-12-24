import { expect, type Page, test } from "@playwright/test";
import { openGuestApp, seedTransactions } from "./support/guest";
import { profileInitScript, profileWindow } from "./support/render-profiler";

/**
 * React commit profiling for the transactions and dashboard screens in guest mode
 * (real IndexedDB, no network). It needs the development React build, so run it with
 * `bun run performance:render` (Vite dev server). The init script installs a minimal
 * DevTools hook and, on every commit, walks the fiber tree and records which
 * components performed work (`PerformedWork` flag) and their self `actualDuration`.
 * Dev StrictMode double render is not part of `actualDuration`; absolute ms are
 * diagnostic, the commit and render counts are the comparable signal.
 */

const measure = async (page: Page, label: string, action: () => Promise<void>, results: unknown[]) => {
	const profile = await profileWindow(page, action);
	results.push({
		label,
		...profile,
		components: profile.components.slice(0, 40),
		triggers: profile.triggers.slice(0, 10),
	});
};

test("React commits and component renders on transactions and dashboard (guest, IndexedDB)", async ({
	page,
	baseURL,
}, testInfo) => {
	await openGuestApp(page, baseURL!, "guest_render_profile");
	await page.addInitScript(profileInitScript);
	// Optional visual evidence: RENDER_PROFILE_VIEWPORT=390x844 RENDER_PROFILE_SCREENSHOTS=/tmp/dir
	// Default 1440x900: the period picker popover does not fit in the 1280x720 default viewport.
	const viewport = (process.env.RENDER_PROFILE_VIEWPORT ?? "1440x900").split("x").map(Number);
	if (viewport.length === 2) await page.setViewportSize({ height: viewport[1]!, width: viewport[0]! });
	const screenshots = process.env.RENDER_PROFILE_SCREENSHOTS;
	const shot = async (name: string) => {
		if (screenshots) await page.screenshot({ path: `${screenshots}/${name}.png` });
	};
	await seedTransactions(page);

	const results: unknown[] = [];

	// Transactions (RENDER_PROFILE_ONLY=dashboard skips them).
	if (process.env.RENDER_PROFILE_ONLY !== "dashboard") {
		await page.goto("/transactions");
		await expect(page.getByRole("heading", { exact: true, name: "Transações" })).toBeVisible();
		await expect(page.locator(".animate-pulse")).toHaveCount(0);
		await page.waitForTimeout(800);
		await shot("transactions-initial");
		await measure(
			page,
			"transactions: scroll loads more pages",
			async () => {
				for (let step = 0; step < 6; step++) {
					await page.mouse.move(600, 500);
					await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
					await page.mouse.wheel(0, 4000);
					await page.waitForTimeout(500);
				}
			},
			results,
		);
		await page.evaluate(() => window.scrollTo(0, 0));
		await shot("transactions-after-scroll");
		await measure(
			page,
			"transactions: open and close create dialog",
			async () => {
				for (let round = 0; round < 3; round++) {
					await page.getByRole("button", { exact: true, name: "Nova transação" }).click();
					await expect(page.getByRole("dialog")).toBeVisible();
					await page.getByRole("button", { exact: true, name: "Fechar" }).click();
					await expect(page.getByRole("dialog")).toHaveCount(0);
				}
			},
			results,
		);
		await measure(
			page,
			"transactions: type search (12 characters)",
			async () => {
				await page.getByLabel("Pesquisar transações").click();
				await page.keyboard.type("Compra perfil", { delay: 60 });
				await page.waitForTimeout(800);
			},
			results,
		);
		await page.getByLabel("Pesquisar transações").fill("");
		await page.waitForTimeout(800);
		await measure(
			page,
			"transactions: change period",
			async () => {
				await page.getByRole("button", { name: "Todas as datas" }).click();
				await page.getByRole("button", { name: "Mês anterior" }).click();
				await page.getByRole("button", { name: "Mês anterior" }).click();
				await page.getByRole("button", { name: /^10 de agosto/i }).click();
				await page.getByRole("button", { name: /^25 de agosto/i }).click();
				await page.getByRole("button", { name: "Aplicar" }).click();
				await page.waitForTimeout(800);
			},
			results,
		);
	}

	// Dashboard.
	await page.goto("/");
	await expect(page.getByRole("heading", { exact: true, name: "Visão geral" })).toBeVisible({
		timeout: 45000,
	});
	await expect(page.locator(".animate-pulse")).toHaveCount(0, { timeout: 30000 });
	await page.waitForTimeout(800);
	await shot("dashboard");
	if (screenshots) {
		await page
			.locator("main section[aria-label='Patrimônio'], main section[aria-label='Entradas e gastos']")
			.first()
			.scrollIntoViewIfNeeded();
		await page.waitForTimeout(2000);
		await shot("dashboard-chart");
		await page.evaluate(() => document.querySelector("main")?.scrollTo?.(0, 0));
	}
	await measure(
		page,
		"dashboard: idle 2 s",
		async () => {
			await page.waitForTimeout(2000);
		},
		results,
	);
	await measure(
		page,
		"dashboard: change period",
		async () => {
			await page.getByRole("tab", { name: "Personalizado" }).click();
			await page.getByRole("button", { name: /^1 de outubro/i }).click();
			await page.getByRole("button", { name: /^30 de outubro/i }).click();
			await page.getByRole("button", { name: "Aplicar" }).click();
			await expect(page.locator("main .animate-pulse")).toHaveCount(0);
			await page.waitForTimeout(600);
		},
		results,
	);
	await measure(
		page,
		"dashboard: open and close create transaction dialog",
		async () => {
			for (let round = 0; round < 3; round++) {
				await page.getByRole("button", { exact: true, name: "Nova transação" }).click();
				await expect(page.getByRole("dialog")).toBeVisible();
				await page.getByRole("button", { exact: true, name: "Fechar" }).click();
				await expect(page.getByRole("dialog")).toHaveCount(0);
			}
		},
		results,
	);

	await testInfo.attach("render-profile", {
		body: JSON.stringify({ diagnostic: true, results }, null, 2),
		contentType: "application/json",
	});
	const out = process.env.RENDER_PROFILE_OUTPUT;
	if (out) (await import("node:fs")).writeFileSync(out, JSON.stringify(results, null, 2));
	console.log(
		JSON.stringify(
			results.map(item => item),
			null,
			1,
		),
	);
});
