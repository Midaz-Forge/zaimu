import { defineConfig } from "@playwright/test";

// Headless and without timing assertions, so it runs in CI. It needs the development React build (fiber data) and the
// dev server's source modules to seed the guest data.
const port = Number(process.env.BROWSER_PORT ?? 5176);
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
	forbidOnly: Boolean(process.env.CI),
	// The budgets count instead of timing, so the tests can share the machine.
	// Worker count is set by scripts/browser-budget.ts via PLAYWRIGHT_WORKERS (default 1).
	fullyParallel: true,
	outputDir: "/tmp/zaimu-performance-budgets",
	reporter: [["list"]],
	testDir: "./tests/performance",
	testMatch: "budgets.spec.ts",
	timeout: 600000,
	use: {
		actionTimeout: 15000,
		baseURL,
		launchOptions: { executablePath: process.env.PERFORMANCE_CHROMIUM_PATH },
		trace: "retain-on-failure",
	},
	webServer: {
		command: `PORT=${port} VITE_WATCH_POLLING=false bun x --no-install vite --host 127.0.0.1`,
		reuseExistingServer: false,
		timeout: 120000,
		url: baseURL,
	},
	workers: Number(process.env.PLAYWRIGHT_WORKERS ?? 1),
});
