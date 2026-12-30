import { defineConfig } from "@playwright/test";

const port = Number(process.env.BROWSER_PORT ?? 5173);
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
	outputDir: "/tmp/zaimu-browser-performance",
	reporter: [["list"], ["json", { outputFile: "/tmp/zaimu-browser-performance/result.json" }]],
	testDir: "./tests/performance",
	testIgnore: ["**/budgets.spec.ts", "**/frame-cost.spec.ts", "**/render-profile.spec.ts"],
	timeout: 1200000,
	use: {
		actionTimeout: 15000,
		baseURL,
		headless: false,
		launchOptions: { executablePath: process.env.PERFORMANCE_CHROMIUM_PATH },
		trace: "retain-on-failure",
	},
	webServer: {
		command: `bun x --no-install vite preview --host 127.0.0.1 --port ${port} --strictPort`,
		reuseExistingServer: false,
		timeout: 60000,
		url: baseURL,
	},
	// Set by scripts/browser-budget.ts; browser runs stay at one worker unless explicitly budgeted otherwise.
	workers: Number(process.env.PLAYWRIGHT_WORKERS ?? 1),
});
