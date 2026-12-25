import { expect, type Page, test } from "@playwright/test";

const ANDROID =
	"Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";

/** Stands in for the native shell: records every plugin command and answers the Android update check. */
async function openShell(page: Page, version?: string, silent = false) {
	await page.addInitScript(
		answer => {
			window.commands = [];
			Object.assign(window, {
				__TAURI_INTERNALS__: {
					invoke: async (command: string, args?: { silent?: boolean }) => {
						window.commands.push(args?.silent ? `${command} silent` : command);
						return command.endsWith("|check") ? answer : {};
					},
				},
				isTauri: true,
			});
		},
		{ silent, version },
	);
	await page.goto("/tests/browser/fixtures/app-update.html");
}

test.describe("Android", () => {
	test.use({ userAgent: ANDROID, viewport: { height: 800, width: 390 } });

	test("offers the channel's newest build and installs it only on demand", async ({ page }) => {
		await openShell(page, "0.0.0-nightly.15");
		await expect(page.getByText("A versão 0.0.0-nightly.15 está disponível.")).toBeVisible();
		expect(await page.evaluate(() => window.commands)).toEqual(["plugin:android-update|check"]);

		await page.getByRole("button", { exact: true, name: "Atualizar" }).click();
		await expect
			.poll(() => page.evaluate(() => window.commands))
			.toEqual(["plugin:android-update|check", "plugin:android-update|install"]);
	});

	test("installs by itself, without a banner, when Android allows it", async ({ page }) => {
		await openShell(page, "0.0.0-nightly.15", true);
		await expect
			.poll(() => page.evaluate(() => window.commands))
			.toEqual(["plugin:android-update|check", "plugin:android-update|install silent"]);
		await expect(page.getByRole("button")).toHaveCount(0);
	});

	test("stays hidden when the installed build is the newest", async ({ page }) => {
		await openShell(page);
		await expect.poll(() => page.evaluate(() => window.commands)).toHaveLength(1);
		await expect(page.getByRole("button")).toHaveCount(0);
	});
});

test.describe("iOS", () => {
	test.use({ userAgent: IPHONE });

	test("never checks for updates", async ({ page }) => {
		await openShell(page, "9.9.9");
		await page.waitForLoadState("networkidle");
		expect(await page.evaluate(() => window.commands)).toEqual([]);
	});
});
