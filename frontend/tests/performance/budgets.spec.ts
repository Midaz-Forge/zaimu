import { expect, type Page, test } from "@playwright/test";
import { openGuestApp, openSettled, seedTransactions } from "./support/guest";
import { profileInitScript, profileWindow } from "./support/render-profiler";

/**
 * Pass/fail performance budgets of the screens, in guest mode. Every budget counts something (animations, effects,
 * React commits, DOM nodes, listeners, requests) instead of timing it, so the result does not change with the machine
 * running it. Admin screens need an administrator identity and are not part of the guest budget.
 */

const appScreens = [
	"/",
	"/transactions",
	"/accounts",
	"/recurring",
	"/budget",
	"/credit-cards",
	"/debts",
	"/more",
	"/loans",
	"/sharing",
	"/tools",
	"/tools/loan-comparison",
	"/preferences",
	"/account",
	"/bank-sync",
];
/** Public and authentication screens render without a session and need no seeded data. */
const publicScreens = [
	"/privacy",
	"/terms",
	"/delete-account",
	"/auth",
	"/auth/register",
	"/auth/forgot-password",
	"/auth/reset-password",
	"/auth/verify-email",
];
const viewports = { desktop: { height: 900, width: 1440 }, mobile: { height: 844, width: 390 } };
const mobileTabs = ["Visão geral", "Transações", "Contas", "Cartões", "Mais"];
const CYCLES = 50;

/** What makes a browser keep drawing, or redraw more than needed, on the current screen. */
const paintOffenders = (page: Page) =>
	page.evaluate(() => {
		const describe = (element: Element) => element.outerHTML.slice(0, 160);
		const layoutProperties = new Set([
			"bottom",
			"height",
			"left",
			"margin",
			"padding",
			"right",
			"top",
			"width",
		]);
		const animations = document.getAnimations().map(animation => {
			const effect = animation.effect as KeyframeEffect;
			return {
				endless: effect.getComputedTiming().endTime === Number.POSITIVE_INFINITY,
				name:
					(animation as CSSAnimation).animationName ??
					(animation as CSSTransition).transitionProperty,
				properties: effect.getKeyframes().flatMap(frame => Object.keys(frame)),
				target: effect.target ? describe(effect.target) : "",
			};
		});
		// A backdrop filter on content that scrolls is recomputed on every frame of the scroll. Floating layers
		// (navigation, toasts, popovers, dialogs) are the only ones with something worth blurring behind them.
		const floats = (element: Element | null): boolean =>
			Boolean(element) &&
			(["fixed", "sticky"].includes(getComputedStyle(element!).position) ||
				floats(element!.parentElement));
		return {
			endlessAnimations: animations
				.filter(animation => animation.endless)
				.map(animation => `${animation.name} ${animation.target}`),
			inFlowBackdropFilters: [...document.querySelectorAll("main *")]
				.filter(element => getComputedStyle(element).backdropFilter !== "none" && !floats(element))
				.map(describe),
			layoutAnimations: animations
				.filter(
					animation =>
						animation.endless && animation.properties.some(key => layoutProperties.has(key)),
				)
				.map(animation => `${animation.name} ${animation.target}`),
		};
	});

async function expectSettledScreens(page: Page, screens: readonly string[]) {
	for (const screen of screens) {
		await openSettled(page, screen);
		// Late data may still be drawing a placeholder; one that never goes away fails here.
		await expect.soft
			.poll(async () => (await paintOffenders(page)).endlessAnimations, {
				message: `endless animations on ${screen}`,
				timeout: 20000,
			})
			.toEqual([]);
		const offenders = await paintOffenders(page);
		expect.soft(offenders.layoutAnimations, `layout animations on ${screen}`).toEqual([]);
		expect.soft(offenders.inFlowBackdropFilters, `backdrop filters in the flow of ${screen}`).toEqual([]);
		const nodes = await page.evaluate(() => document.getElementsByTagName("*").length);
		expect.soft(nodes, `DOM nodes on ${screen}`).toBeLessThan(4000);
	}
}

for (const [device, viewport] of Object.entries(viewports)) {
	test(`settled app screens stay still (${device})`, async ({ page, baseURL }) => {
		test.setTimeout(1_200_000);
		await page.setViewportSize(viewport);
		await openGuestApp(page, baseURL!, "guest_budgets");
		await seedTransactions(page);
		await expectSettledScreens(page, appScreens);
	});

	test(`settled public and authentication screens stay still (${device})`, async ({ page, baseURL }) => {
		test.setTimeout(600_000);
		await page.setViewportSize(viewport);
		await openGuestApp(page, baseURL!, "guest_budgets_public");
		await expectSettledScreens(page, publicScreens);
	});
}

/**
 * React work per interaction. The limits hold the figures measured on 2026-12-24 with room for incidental commits; a
 * failure means something started to render far more often, not that a machine is slow.
 */
test("React commits per interaction stay within budget", async ({ page, baseURL }) => {
	await page.setViewportSize(viewports.desktop);
	await openGuestApp(page, baseURL!, "guest_budgets");
	await page.addInitScript(profileInitScript);
	await seedTransactions(page);
	const budget = async (label: string, commits: number, action: () => Promise<void>) => {
		const profile = await profileWindow(page, action);
		console.log(`${label}: ${profile.commits} commits (budget ${commits})`);
		expect
			.soft(profile.commits, `${label}: ${JSON.stringify(profile.triggers.slice(0, 5))}`)
			.toBeLessThanOrEqual(commits);
	};

	await openSettled(page, "/");
	await budget("dashboard idle for 2 s", 3, () => page.waitForTimeout(2000));
	await budget("dashboard opens and closes the transaction dialog", 30, () => openAndCloseDialog(page));

	await openSettled(page, "/transactions");
	await budget("transactions idle for 2 s", 3, () => page.waitForTimeout(2000));
	await budget("transactions opens and closes the transaction dialog", 30, () => openAndCloseDialog(page));
	await budget("transactions searches 12 characters", 40, async () => {
		await page.getByLabel("Pesquisar transações").click();
		await page.keyboard.type("Compra perfi", { delay: 60 });
		await page.waitForTimeout(800);
	});
});

/**
 * A long-lived session must not accumulate DOM, mounted dialogs, listeners, requests or heap as the user moves
 * between tabs, opens dialogs and sends the app to the background and back.
 */
test("repeated tab switches, dialogs and background returns stay bounded", async ({
	page,
	baseURL,
}, testInfo) => {
	test.setTimeout(1_200_000);
	await page.setViewportSize(viewports.mobile);
	await openGuestApp(page, baseURL!, "guest_budgets_cycles");
	await page.addInitScript(() => {
		type Listener = EventListenerOrEventListenerObject;
		const live = new Map<EventTarget, Map<string, Set<Listener>>>();
		const proto = EventTarget.prototype;
		const tracked = (target: EventTarget) => target === window || target === document;
		const keyOf = (type: string, options?: boolean | EventListenerOptions) =>
			`${type}:${typeof options === "boolean" ? options : Boolean(options?.capture)}`;
		const originalAdd = proto.addEventListener;
		const originalRemove = proto.removeEventListener;
		const remove = (target: EventTarget, key: string, listener: Listener) => {
			live.get(target)?.get(key)?.delete(listener);
		};
		proto.addEventListener = function (type, listener, options) {
			const once = typeof options === "object" && Boolean(options?.once);
			if (tracked(this) && listener && !once) {
				const key = keyOf(type, options);
				const map = live.get(this) ?? new Map<string, Set<Listener>>();
				live.set(this, map);
				const set = map.get(key) ?? new Set<Listener>();
				map.set(key, set);
				set.add(listener);
				const signal = typeof options === "object" ? options?.signal : undefined;
				signal?.addEventListener("abort", () => remove(this, key, listener), { once: true });
			}
			return originalAdd.call(this, type, listener, options);
		};
		proto.removeEventListener = function (type, listener, options) {
			if (tracked(this) && listener) remove(this, keyOf(type, options), listener);
			return originalRemove.call(this, type, listener, options);
		};
		Object.assign(window, {
			__liveListeners: () => {
				let total = 0;
				for (const map of live.values()) for (const set of map.values()) total += set.size;
				return total;
			},
		});
	});
	// Only data reads count: route chunks are lazy-loaded on navigation intent and are bounded by the build.
	const requests: string[] = [];
	page.on("request", request => {
		if (!["fetch", "xhr"].includes(request.resourceType())) return;
		const url = new URL(request.url());
		if (url.origin === baseURL) requests.push(url.pathname);
	});
	await seedTransactions(page);
	const cdp = await page.context().newCDPSession(page);
	const snapshot = async () => {
		await cdp.send("HeapProfiler.collectGarbage");
		const { usedSize } = await cdp.send("Runtime.getHeapUsage");
		const values = await page.evaluate(() => ({
			dialogs: document.querySelectorAll('[role="dialog"], [data-slot="dialog-overlay"]').length,
			// Hidden tabs stay mounted (Activity) and defer their pending placeholder; only visible pixels count.
			endless: document.getAnimations().filter(animation => {
				const target = (animation.effect as KeyframeEffect).target;
				return (
					target instanceof Element &&
					target.getClientRects().length > 0 &&
					(animation.effect as KeyframeEffect).getComputedTiming().endTime ===
						Number.POSITIVE_INFINITY
				);
			}).length,
			listeners: (window as unknown as { __liveListeners: () => number }).__liveListeners(),
			nodes: document.getElementsByTagName("*").length,
			overflow: [document.body.style.overflow, document.documentElement.style.overflow],
			pulse: [...document.querySelectorAll(".animate-pulse")].filter(
				element => element.getClientRects().length > 0,
			).length,
		}));
		return { ...values, heapMb: Math.round((usedSize / 1_048_576) * 10) / 10 };
	};
	const selectTab = async (name: string) => {
		await page.getByRole("link", { exact: true, name }).click();
		await expect(page.locator("main:visible").first()).toBeVisible({ timeout: 60000 });
	};

	await page.goto("/");
	await expect(page.locator("main:visible").first()).toBeVisible({ timeout: 60000 });
	// Warm every tab and the dialog once, so lazy modules and one-time listeners are not part of the cycles.
	for (const tab of mobileTabs) await selectTab(tab);
	await selectTab("Transações");
	await openAndCloseDialog(page);
	await expect(page.locator(".animate-pulse:visible")).toHaveCount(0, { timeout: 60000 });
	await page.waitForTimeout(2000);
	const baseline = await snapshot();
	const requestsAtBaseline = requests.length;

	for (let cycle = 0; cycle < CYCLES; cycle++) await selectTab(mobileTabs[cycle % mobileTabs.length]!);
	const afterTabs = await snapshot();
	for (let cycle = 0; cycle < CYCLES; cycle++) await openAndCloseDialog(page);
	const afterDialogs = await snapshot();
	for (let cycle = 0; cycle < CYCLES; cycle++) {
		await cdp.send("Page.setWebLifecycleState", { state: "frozen" });
		await cdp.send("Page.setWebLifecycleState", { state: "active" });
	}
	await page.waitForTimeout(500);
	const afterBackground = await snapshot();

	const report = {
		afterBackground,
		afterDialogs,
		afterTabs,
		baseline,
		requests: requests.slice(requestsAtBaseline),
	};
	console.log(`Repeated navigation: ${JSON.stringify(report)}`);
	await testInfo.attach("repeated-navigation", {
		body: JSON.stringify(report, null, 2),
		contentType: "application/json",
	});
	const checks = [
		["tab switches", afterTabs],
		["dialog cycles", afterDialogs],
		["background returns", afterBackground],
	] as const;
	for (const [label, sample] of checks) {
		expect.soft(sample.dialogs, `${label}: dialogs or overlays left mounted`).toBe(0);
		expect.soft(sample.endless, `${label}: endless animations`).toBe(0);
		expect.soft(sample.pulse, `${label}: loading placeholders`).toBe(0);
		expect.soft(sample.overflow, `${label}: scroll lock left behind`).toEqual(["", ""]);
		expect.soft(sample.nodes, `${label}: DOM nodes`).toBeLessThanOrEqual(baseline.nodes + 100);
		expect.soft(sample.listeners, `${label}: live listeners`).toBeLessThanOrEqual(baseline.listeners + 5);
		expect
			.soft(sample.heapMb, `${label}: JS heap`)
			.toBeLessThanOrEqual(Math.ceil(baseline.heapMb * 1.25 + 2));
	}
	expect.soft(requests.slice(requestsAtBaseline), "data requests during the cycles").toEqual([]);
});

async function openAndCloseDialog(page: Page) {
	await page.getByRole("button", { exact: true, name: "Nova transação" }).click();
	await expect(page.getByRole("dialog")).toBeVisible();
	await page.getByRole("button", { exact: true, name: "Fechar" }).click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
}
