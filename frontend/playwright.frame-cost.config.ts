import { defineConfig } from "@playwright/test";

// Paint and composite cost per screen on a real GPU (headed). Serves with the Vite dev server so the guest data can be
// seeded through the app's own `dataService`; the figures are comparative, not absolute.
const port = Number(process.env.BROWSER_PORT ?? 5175);
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
	outputDir: "/tmp/zaimu-frame-cost",
	reporter: [["list"]],
	testDir: "./tests/performance",
	testMatch: "frame-cost.spec.ts",
	timeout: 900000,
	use: {
		actionTimeout: 15000,
		baseURL,
		headless: false,
		launchOptions: {
			args: [
				"--ignore-gpu-blocklist",
				"--use-gl=angle",
				"--use-angle=gl",
				"--enable-gpu-rasterization",
			],
			executablePath: process.env.PERFORMANCE_CHROMIUM_PATH,
		},
		viewport: { height: 900, width: 1440 },
	},
	webServer: {
		command: `PORT=${port} VITE_WATCH_POLLING=false bun x --no-install vite --host 127.0.0.1`,
		reuseExistingServer: false,
		timeout: 120000,
		url: baseURL,
	},
	// Set by scripts/browser-budget.ts; browser runs stay at one worker unless explicitly budgeted otherwise.
	workers: Number(process.env.PLAYWRIGHT_WORKERS ?? 1),
});
