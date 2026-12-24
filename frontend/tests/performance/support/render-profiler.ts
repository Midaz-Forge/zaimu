import type { Page } from "@playwright/test";

/**
 * React commit profiler for a development build. The init script installs a minimal DevTools hook and, on every commit,
 * walks the fiber tree and records which components performed work (`PerformedWork` flag) and their self
 * `actualDuration`. Commit and render counts are stable between machines; milliseconds are diagnostic.
 */

export interface ComponentStat {
	name: string;
	renders: number;
	selfMs: number;
}
export interface WindowProfile {
	commits: number;
	commitMs: number;
	components: ComponentStat[];
	/** Rendered components whose nearest composite ancestor did not render: the update origins. */
	triggers: ComponentStat[];
}
interface Profiler {
	start(): void;
	stop(): WindowProfile;
}
declare global {
	interface Window {
		__renderProfiler: Profiler;
	}
}

export const profileInitScript = () => {
	const PERFORMED_WORK = 1;
	const tags = new Set([0, 1, 11, 14, 15]);
	let recording = false;
	let commits = 0;
	let commitMs = 0;
	let stats = new Map<string, ComponentStat>();
	let triggers = new Map<string, ComponentStat>();
	const nameOf = (fiber: { type: unknown }) => {
		const type = fiber.type as {
			$$typeof?: symbol;
			displayName?: string;
			name?: string;
			render?: { displayName?: string; name?: string };
			type?: { displayName?: string; name?: string };
		} | null;
		if (!type) return "(unknown)";
		if (typeof type === "function") return type.displayName || type.name || "(anonymous)";
		const inner = type.render ?? type.type;
		return type.displayName || inner?.displayName || inner?.name || "(anonymous)";
	};
	interface Fiber {
		actualDuration: number;
		alternate: Fiber | null;
		child: Fiber | null;
		flags: number;
		sibling: Fiber | null;
		tag: number;
		type: unknown;
	}
	// Same rule as the React DevTools profiler: a subtree whose first child is shared with the
	// alternate fiber was bailed out, so its stale `PerformedWork` flags must not be counted.
	const visit = (fiber: Fiber, ancestorRendered = false) => {
		let rendered = ancestorRendered;
		if (tags.has(fiber.tag) && fiber.flags & PERFORMED_WORK) {
			rendered = true;
			let children = 0;
			for (let child = fiber.child; child; child = child.sibling) children += child.actualDuration || 0;
			const name = nameOf(fiber);
			const stat = stats.get(name) ?? { name, renders: 0, selfMs: 0 };
			stat.renders++;
			stat.selfMs += Math.max(0, (fiber.actualDuration || 0) - children);
			stats.set(name, stat);
			if (!ancestorRendered) {
				const trigger = triggers.get(name) ?? { name, renders: 0, selfMs: 0 };
				trigger.renders++;
				trigger.selfMs += Math.max(0, fiber.actualDuration || 0);
				triggers.set(name, trigger);
			}
		}
		if (fiber.child && (!fiber.alternate || fiber.child !== fiber.alternate.child))
			for (let child: Fiber | null = fiber.child; child; child = child.sibling) visit(child, rendered);
	};
	const walk = (root: Fiber) => visit(root);
	let nextId = 1;
	Object.assign(window, {
		__REACT_DEVTOOLS_GLOBAL_HOOK__: {
			checkDCE() {},
			inject: () => nextId++,
			isDisabled: false,
			onCommitFiberRoot(_id: number, root: { current: Fiber }) {
				if (!recording) return;
				commits++;
				commitMs += root.current.actualDuration || 0;
				walk(root.current);
			},
			onCommitFiberUnmount() {},
			onPostCommitFiberRoot() {},
			renderers: new Map(),
			supportsFiber: true,
		},
		__renderProfiler: {
			start() {
				commits = 0;
				commitMs = 0;
				stats = new Map();
				triggers = new Map();
				recording = true;
			},
			stop() {
				recording = false;
				return {
					commitMs,
					commits,
					components: [...stats.values()].sort(
						(a, b) => b.renders - a.renders || b.selfMs - a.selfMs,
					),
					triggers: [...triggers.values()].sort(
						(a, b) => b.renders - a.renders || b.selfMs - a.selfMs,
					),
				};
			},
		},
	});
};

export async function profileWindow(page: Page, action: () => Promise<void>) {
	await page.evaluate(() => window.__renderProfiler.start());
	await action();
	await page.evaluate(
		() =>
			new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
	);
	await page.waitForTimeout(400);
	return page.evaluate(() => window.__renderProfiler.stop());
}
