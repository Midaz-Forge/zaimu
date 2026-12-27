import { setTimeout as sleep } from "node:timers/promises";
import { enabled, linkedOperation, recordOutboxBacklog } from "@zaimu/observability";
import type { EventBrokerPort } from "~/shared/application/ports";
import { PostgresOutbox } from "./PostgresOutbox";

export class OutboxPublisher {
	private readonly stopping = new AbortController();
	private loop?: Promise<void>;
	constructor(
		private readonly broker: EventBrokerPort,
		private readonly outbox = new PostgresOutbox(),
		private readonly pause = (ms: number, signal: AbortSignal): Promise<unknown> =>
			sleep(ms, undefined, { signal }).catch(() => undefined),
	) {}
	async publishBatch() {
		const startedAt = performance.now();
		const events = await this.outbox.claim();
		let failed = 0;
		const published: string[] = [];
		for (const event of events) {
			try {
				const command = event.eventType.startsWith("command.");
				await linkedOperation("messaging.publish", event.telemetryContext, () =>
					this.broker.publish(
						command ? "zaimu.commands" : "zaimu.shared",
						command
							? event.eventType.slice("command.".length)
							: `domain.${event.aggregateType}.${event.eventType}`,
						event,
					),
				);
				published.push(event.eventId);
			} catch (error) {
				failed++;
				await this.outbox.release(event.eventId, error);
			}
		}
		// One statement per batch instead of one write per event; a crash before it only republishes after the lease.
		await this.outbox.markPublishedMany(published);
		if (events.length > 0)
			console.info(
				JSON.stringify({
					claimed: events.length,
					durationMs: Number((performance.now() - startedAt).toFixed(2)),
					failed,
					published: events.length - failed,
					type: "outbox_batch",
				}),
			);
		return events.length;
	}
	/** @otel-ignore Scheduler lifetime is not an operation; each publication batch has its own budget. */
	run(pollIntervalMs = 500, maxIdleIntervalMs = 2000) {
		this.loop ??= this.poll(pollIntervalMs, maxIdleIntervalMs);
		return this.loop;
	}
	/** @otel-ignore The loop's lifetime is not an operation. */
	private async poll(pollIntervalMs: number, maxIdleIntervalMs: number) {
		const { signal } = this.stopping;
		let delay = pollIntervalMs;
		let observedAt = 0;
		while (!signal.aborted) {
			if (enabled() && Date.now() - observedAt >= 15000) {
				observedAt = Date.now();
				try {
					recordOutboxBacklog(await this.outbox.backlog());
				} catch {
					/* Telemetry reads must not stop publication. */
				}
			}
			// A transient failure (database hiccup, lost connection) must not end the loop: the worker would
			// keep consuming while nothing new is ever published, silently stalling every command.
			const count = await this.publishBatch().catch(error => {
				console.error("Outbox publish batch failed; retrying", error);
				return 0;
			});
			// Idle polling backs off (doubling up to the cap) so an empty outbox stops claiming twice a second;
			// any claimed work returns to the base interval.
			if (count === 0) {
				await this.pause(delay, signal);
				delay = Math.min(
					Math.max(delay * 2, pollIntervalMs),
					Math.max(maxIdleIntervalMs, pollIntervalMs),
				);
			} else delay = pollIntervalMs;
		}
	}
	/** Resolves once the batch in progress is published and recorded. */
	async stop() {
		this.stopping.abort();
		await this.loop;
	}
}
