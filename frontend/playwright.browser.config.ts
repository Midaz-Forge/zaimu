// Functional browser scenarios (tests/browser), all served by one Vite dev server. Run every one with
// `bun run test:browser`, or one with `bun run test:browser toasts.spec.ts`; add `--headed` to watch.
import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.BROWSER_PORT ?? 55461);
const baseURL = `http://127.0.0.1:${port}`;
const overlays = "overlay-dismissal.spec.ts";
export default defineConfig({
	expect: { timeout: 120000 },
	forbidOnly: Boolean(process.env.CI),
	outputDir: `/tmp/zaimu-browser-results-${port}`,
	projects: [
		{ name: "desktop", testIgnore: overlays, use: { ...devices["Desktop Chrome"] } },
		// Only the scenarios written for both form factors run again on a phone.
		{
			name: "mobile",
			testMatch: ["loan-comparison.spec.ts", "loans.spec.ts", "toasts.spec.ts"],
			use: { ...devices["Pixel 7"] },
		},
		{ name: "narrow", testMatch: overlays, use: { viewport: { height: 844, width: 390 } } },
	],
	reporter: [["list"]],
	testDir: "./tests/browser",
	timeout: 240000,
	use: {
		baseURL,
		launchOptions: { executablePath: process.env.BROWSER_CHROMIUM_PATH },
		trace: "retain-on-failure",
	},
	webServer: {
		command:
			"bunx --no-install vite --config vite.single-select.config.ts --configLoader runner --host 127.0.0.1",
		// The API address is never reached: every scenario intercepts requests leaving the dev server.
		env: { PORT: String(port), VITE_API_URL: "http://127.0.0.1:55452", VITE_APP_URL: "" },
		reuseExistingServer: false,
		timeout: 120000,
		url: baseURL,
	},
	// Set by scripts/browser-budget.ts; browser runs stay at one worker unless explicitly budgeted otherwise.
	workers: Number(process.env.PLAYWRIGHT_WORKERS ?? 1),
});
