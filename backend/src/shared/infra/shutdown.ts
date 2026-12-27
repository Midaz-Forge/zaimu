import { shutdown as shutdownTelemetry } from "@zaimu/observability/sdk";

/** Covers the 6 s that standby workers get to flush their own telemetry. */
const CLOSE_TIMEOUT_MS = 7000;

/** Whether `work` settled in time; a failure is logged and counts as settled. */
async function settlesWithin(timeoutMs: number, work: () => Promise<unknown>) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			Promise.try(work).then(
				() => true,
				error => {
					console.error("Shutdown step failed", error);
					return true;
				},
			),
			new Promise<boolean>(resolve => {
				timer = setTimeout(resolve, timeoutMs, false);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

const stopping = new AbortController();
/** Aborted on the first stop signal: open-ended work, such as event streams, must end instead of holding the drain. */
export const shutdownSignal = stopping.signal;

/**
 * On the first SIGTERM/SIGINT: `drain` stops taking work and waits for what is in flight, at most
 * `SHUTDOWN_TIMEOUT_MS` (default 15 s); then `close` releases connections (at most 7 s) and telemetry is flushed (at
 * most 5 s), so everything fits Kubernetes' default 30 s grace period. The process always exits; work cut short relies
 * on the at-least-once redelivery of the broker, the outbox and SQS.
 */
export function onShutdown({
	close,
	drain,
}: {
	close?: () => Promise<unknown>;
	drain: () => Promise<unknown>;
}) {
	const stop = /* @otel-ignore */ async () => {
		if (stopping.signal.aborted) return;
		stopping.abort();
		if (!(await settlesWithin(Number(process.env.SHUTDOWN_TIMEOUT_MS) || 15_000, drain)))
			console.error("Shutdown deadline reached with work still in flight");
		if (close) await settlesWithin(CLOSE_TIMEOUT_MS, close);
		await settlesWithin(5000, async () => shutdownTelemetry());
		process.exit(0);
	};
	process.on("SIGTERM", stop);
	process.on("SIGINT", stop);
}
