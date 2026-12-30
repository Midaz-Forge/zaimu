import { defineConfig } from "@playwright/test";

// React commit profiling needs a development React build (fiber timings), so this
// config serves the app with the Vite dev server instead of `vite preview`.
const port = Number(process.env.BROWSER_PORT ?? 5174);
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
	outputDir: "/tmp/zaimu-render-profile",
	reporter: [["list"]],
	testDir: "./tests/performance",
	testMatch: "render-profile.spec.ts",
	timeout: 600000,
	use: {
		actionTimeout: 15000,
		baseURL,
		headless: true,
		launchOptions: { executablePath: process.env.PERFORMANCE_CHROMIUM_PATH },
		trace: "retain-on-failure",
	},
	webServer: {
		command: `PORT=${port} bun x --no-install vite --host 127.0.0.1`,
		reuseExistingServer: false,
		timeout: 120000,
		url: baseURL,
	},
	// Set by scripts/browser-budget.ts; browser runs stay at one worker unless explicitly budgeted otherwise.
	workers: Number(process.env.PLAYWRIGHT_WORKERS ?? 1),
});
