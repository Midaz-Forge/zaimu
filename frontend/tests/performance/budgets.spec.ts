import { expect, type Page, test } from "@playwright/test";
import { openGuestApp, openSettled, seedTransactions } from "./support/guest";
import { profileInitScript, profileWindow } from "./support/render-profiler";

/**
 * Pass/fail performance budgets of the screens, in guest mode. Every budget counts something (animations, effects,
 * React commits, DOM nodes) instead of timing it, so the result does not change with the machine running it.
 */

const screens = [
	"/",
	"/transactions",
	"/accounts",
	"/recurring",
	"/budget",
	"/credit-cards",
	"/debts",
	"/more",
];
const viewports = { desktop: { height: 900, width: 1440 }, mobile: { height: 844, width: 390 } };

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

for (const [device, viewport] of Object.entries(viewports)) {
	test(`settled screens stay still (${device})`, async ({ page, baseURL }) => {
		await page.setViewportSize(viewport);
		await openGuestApp(page, baseURL!, "guest_budgets");
		await seedTransactions(page);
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
			expect
				.soft(offenders.inFlowBackdropFilters, `backdrop filters in the flow of ${screen}`)
				.toEqual([]);
			const nodes = await page.evaluate(() => document.getElementsByTagName("*").length);
			expect.soft(nodes, `DOM nodes on ${screen}`).toBeLessThan(4000);
		}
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

async function openAndCloseDialog(page: Page) {
	await page.getByRole("button", { exact: true, name: "Nova transação" }).click();
	await expect(page.getByRole("dialog")).toBeVisible();
	await page.getByRole("button", { exact: true, name: "Fechar" }).click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
}
