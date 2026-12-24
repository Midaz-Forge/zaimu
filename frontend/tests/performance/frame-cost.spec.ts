import { writeFileSync } from "node:fs";
import { type Browser, type CDPSession, type Page, test } from "@playwright/test";
import { openGuestApp, openSettled, seedTransactions } from "./support/guest";

/**
 * Paint/composite cost of the screens in guest mode. For each screen it samples an idle window and a scroll window and
 * reports CPU time per browser process (renderer, GPU), frame intervals and long tasks. `FRAME_COST_VARIANTS=all` also
 * repeats each sample with one visual effect disabled at a time, to attribute the cost. Diagnostic only: the figures
 * depend on the machine's GPU, so the pass/fail budgets live in `budgets.spec.ts`.
 */

const WINDOW_MS = 3000;
const variants: Record<string, string> = {
	baseline: "",
	...(process.env.FRAME_COST_VARIANTS === "all"
		? {
				"no-animations": "*,*::before,*::after{animation:none!important}",
				"no-backdrop-filter":
					"*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}",
				"no-blur-filter": "*,*::before,*::after{filter:none!important}",
			}
		: {}),
};
const screens = (
	process.env.FRAME_COST_SCREENS ??
	"/,/transactions,/accounts,/recurring,/budget,/credit-cards,/debts,/more"
).split(",");

async function cpuByProcess(session: CDPSession) {
	const { processInfo } = await session.send("SystemInfo.getProcessInfo");
	const totals: Record<string, number> = {};
	for (const { type, cpuTime } of processInfo) totals[type] = (totals[type] ?? 0) + cpuTime;
	return totals;
}

async function sample(page: Page, session: CDPSession, scroll: boolean) {
	await page.evaluate(() => {
		const state = { frames: [] as number[], longTasks: 0, running: true };
		let last = performance.now();
		const tick = (now: number) => {
			state.frames.push(now - last);
			last = now;
			if (state.running) requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
		new PerformanceObserver(list => {
			for (const entry of list.getEntries()) state.longTasks += entry.duration;
		}).observe({ type: "longtask" });
		Object.assign(window, { __frames: state });
	});
	const before = await cpuByProcess(session);
	const started = Date.now();
	if (scroll) {
		await page.mouse.move(800, 500);
		for (let step = 0; Date.now() - started < WINDOW_MS; step++) {
			await page.mouse.wheel(0, step % 40 < 20 ? 120 : -120);
			await page.waitForTimeout(16);
		}
	} else await page.waitForTimeout(WINDOW_MS);
	const after = await cpuByProcess(session);
	const seconds = (Date.now() - started) / 1000;
	const { frames, longTasks } = await page.evaluate(() => {
		const state = (
			window as unknown as { __frames: { frames: number[]; longTasks: number; running: boolean } }
		).__frames;
		state.running = false;
		return state;
	});
	const sorted = frames.toSorted((a, b) => a - b);
	const percentCpu = (type: string) => Math.round(((after[type]! - (before[type] ?? 0)) / seconds) * 100);
	return {
		fps: Math.round(frames.length / seconds),
		gpuCpu: percentCpu("GPU"),
		longTaskMs: Math.round(longTasks),
		p95FrameMs: Math.round(sorted[Math.floor(sorted.length * 0.95)] ?? 0),
		rendererCpu: percentCpu("renderer"),
	};
}

test("paint cost per screen", async ({ page, browser, baseURL }) => {
	await openGuestApp(page, baseURL!, "guest_frame_cost");
	const [width, height] = (process.env.FRAME_COST_VIEWPORT ?? "1440x900").split("x").map(Number);
	await page.setViewportSize({ height: height!, width: width! });
	await seedTransactions(page);
	const session = await (browser as Browser).newBrowserCDPSession();
	const gpu = await session.send("SystemInfo.getInfo");
	console.log("GPU:", gpu.gpu.devices[0]?.deviceString, JSON.stringify(gpu.gpu.featureStatus));

	const rows: Record<string, unknown>[] = [];
	for (const screen of screens) {
		await openSettled(page, screen);
		for (const [variant, css] of Object.entries(variants)) {
			const style = css ? await page.addStyleTag({ content: css }) : undefined;
			await page.waitForTimeout(500);
			rows.push({ mode: "idle", screen, variant, ...(await sample(page, session, false)) });
			rows.push({ mode: "scroll", screen, variant, ...(await sample(page, session, true)) });
			await style?.evaluate(node => (node as HTMLStyleElement).remove());
		}
		if (process.env.FRAME_COST_SCREENSHOTS)
			await page.screenshot({
				path: `${process.env.FRAME_COST_SCREENSHOTS}/${screen.slice(1) || "dashboard"}-${width}.png`,
			});
	}
	console.table(rows);
	if (process.env.FRAME_COST_OUTPUT)
		writeFileSync(process.env.FRAME_COST_OUTPUT, JSON.stringify(rows, null, 2));
});
