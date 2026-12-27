import { Elysia, sse } from "elysia";
import { requireUserId } from "~/modules/auth";
import { type RealtimeMessage, userEventBus } from "~/shared/infra/realtime";
import { shutdownSignal } from "~/shared/infra/shutdown";

const heartbeatMs = 25_000;

export const RealtimeController = new Elysia({ prefix: "/realtime" }).get(
	"/stream",
	async function* ({ request }) {
		const userId = await requireUserId(request);
		// The client reconnects to another replica instead of holding this one until the shutdown deadline.
		const ended = AbortSignal.any([request.signal, shutdownSignal]);
		const queue: RealtimeMessage[] = [];
		let wake: (() => void) | undefined;
		const unsubscribe = await userEventBus.subscribe(userId, message => {
			queue.push(message);
			wake?.();
		});
		try {
			yield sse({ data: {}, event: "ready" });
			while (!ended.aborted) {
				if (queue.length === 0)
					await new Promise<void>(resolve => {
						const timer = setTimeout(resolve, heartbeatMs);
						wake = () => {
							clearTimeout(timer);
							resolve();
						};
						ended.addEventListener("abort", wake, { once: true });
					});
				wake = undefined;
				const messages = queue.splice(0);
				if (messages.length === 0) yield sse({ data: {}, event: "ping" });
				for (const message of messages) yield sse({ data: message, event: "domain" });
			}
		} finally {
			unsubscribe();
		}
	},
	{ detail: { hide: true } },
);
