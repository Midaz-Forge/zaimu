import { expect, type Page, test } from "@playwright/test";

const ANDROID =
	"Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";

const SITE = "plugin:site-update|check";

/** Stands in for the native shell: records every plugin command and answers the update checks. */
async function openShell(page: Page, version?: string, { silent = false, site = "native" } = {}) {
	await page.addInitScript(
		answer => {
			window.commands = [];
			Object.assign(window, {
				__TAURI_INTERNALS__: {
					invoke: async (command: string, args?: { silent?: boolean }) => {
						window.commands.push(args?.silent ? `${command} silent` : command);
						if (command === "plugin:site-update|check") return answer.site;
						return command.endsWith("|check") ? answer : {};
					},
				},
				isTauri: true,
			});
		},
		{ silent, site, version },
	);
	await page.goto("/tests/browser/fixtures/app-update.html");
}

test.describe("Android", () => {
	test.use({ userAgent: ANDROID, viewport: { height: 800, width: 390 } });

	test("offers the channel's newest build and installs it only on demand", async ({ page }) => {
		await openShell(page, "0.0.0-nightly.15");
		await expect(page.getByText("A versão 0.0.0-nightly.15 está disponível.")).toBeVisible();
		expect(await page.evaluate(() => window.commands)).toEqual([SITE, "plugin:android-update|check"]);

		await page.getByRole("button", { exact: true, name: "Atualizar" }).click();
		await expect
			.poll(() => page.evaluate(() => window.commands))
			.toEqual([SITE, "plugin:android-update|check", "plugin:android-update|install"]);
	});

	test("installs by itself, without a banner, when Android allows it", async ({ page }) => {
		await openShell(page, "0.0.0-nightly.15", { silent: true });
		await expect
			.poll(() => page.evaluate(() => window.commands))
			.toEqual([SITE, "plugin:android-update|check", "plugin:android-update|install silent"]);
		await expect(page.getByRole("button")).toHaveCount(0);
	});

	test("stays hidden when the installed build is the newest", async ({ page }) => {
		await openShell(page);
		await expect.poll(() => page.evaluate(() => window.commands)).toHaveLength(2);
		await expect(page.getByRole("button")).toHaveCount(0);
	});

	for (const site of ["site", "current"])
		test(`never offers the full update when the site answers "${site}"`, async ({ page }) => {
			await openShell(page, "0.0.0-nightly.15", { site });
			await expect.poll(() => page.evaluate(() => window.commands)).toEqual([SITE]);
			await page.waitForLoadState("networkidle");
			expect(await page.evaluate(() => window.commands)).toEqual([SITE]);
			await expect(page.getByRole("button")).toHaveCount(0);
		});
});

test.describe("desktop", () => {
	test("starts without the full updater when only the site changed", async ({ page }) => {
		await openShell(page, "9.9.9", { site: "site" });
		// Once before the interface mounts, once from the banner.
		await expect.poll(() => page.evaluate(() => window.commands)).toEqual([SITE, SITE]);
	});

	test("asks the full updater when the native code changed", async ({ page }) => {
		await openShell(page, undefined, { site: "native" });
		await expect.poll(() => page.evaluate(() => window.commands)).toContain("plugin:updater|check");
	});
});

test.describe("iOS", () => {
	test.use({ userAgent: IPHONE });

	test("only updates the site files", async ({ page }) => {
		await openShell(page, "9.9.9");
		await expect.poll(() => page.evaluate(() => window.commands)).toEqual([SITE]);
		await page.waitForLoadState("networkidle");
		expect(await page.evaluate(() => window.commands)).toEqual([SITE]);
	});
});
