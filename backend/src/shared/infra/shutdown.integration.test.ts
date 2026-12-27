import { expect, test } from "bun:test";
import { Client } from "pg";
import { createEventEnvelope } from "~/shared/application/events";
import { installContractFixture } from "../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../scripts/testing/fixture";
import { WebhookQueueConsumer } from "../../modules/webhooks/infra/WebhookQueueConsumer";
import { RabbitMqBroker } from "./broker/RabbitMqBroker";
import { OutboxPublisher } from "./outbox";

/** Runs a process that registers `drain`, stops it with SIGTERM and reports how it ended. */
async function stopProcess(drain: string, timeoutMs: number) {
	const child = Bun.spawn(
		[
			"bun",
			"-e",
			`import { onShutdown } from "${import.meta.dir}/shutdown.ts";
			onShutdown({ close: async () => console.log("closed"), drain: async () => { ${drain} } });
			setInterval(() => {}, 1000);
			console.log("ready");`,
		],
		{
			env: { ...process.env, OTEL_EXPORTER_OTLP_ENDPOINT: "", SHUTDOWN_TIMEOUT_MS: String(timeoutMs) },
			stderr: "pipe",
			stdout: "pipe",
		},
	);
	const reader = child.stdout.getReader();
	const decoder = new TextDecoder();
	let output = "";
	while (!output.includes("ready")) output += decoder.decode((await reader.read()).value);
	const startedAt = performance.now();
	child.kill("SIGTERM");
	child.kill("SIGTERM");
	for (let part = await reader.read(); !part.done; part = await reader.read())
		output += decoder.decode(part.value);
	return {
		code: await child.exited,
		durationMs: performance.now() - startedAt,
		errors: await new Response(child.stderr).text(),
		output,
	};
}

test("work in flight finishes before the process closes and exits", async () => {
	const result = await stopProcess('await Bun.sleep(300); console.log("drained");', 5000);
	expect(result.code).toBe(0);
	expect(result.output.trim().split("\n")).toEqual(["ready", "drained", "closed"]);
});

test("a drain that never ends is cut at the deadline", async () => {
	const result = await stopProcess("await new Promise(() => {});", 300);
	expect(result.code).toBe(0);
	expect(result.durationMs).toBeLessThan(3000);
	expect(result.output).toContain("closed");
	expect(result.errors).toContain("Shutdown deadline reached");
});

test("the API stops cleanly after answering what it accepted", async () => {
	const probe = Bun.serve({ fetch: () => new Response(), port: 0 });
	const port = probe.port;
	await probe.stop(true);
	const child = Bun.spawn(["bun", "src/main.ts"], {
		cwd: new URL("../../..", import.meta.url).pathname,
		env: {
			...process.env,
			COMPARISON_WORKER_STANDBY: "false",
			DATABASE_URL: requireFixtureUrl("DATABASE_URL"),
			OTEL_EXPORTER_OTLP_ENDPOINT: "",
			PORT: String(port),
			SHUTDOWN_TIMEOUT_MS: "5000",
		},
		stderr: "pipe",
		stdout: "ignore",
	});
	try {
		let healthy = false;
		for (let attempt = 0; attempt < 150 && !healthy; attempt++) {
			healthy = await fetch(`http://127.0.0.1:${port}/health`).then(
				response => response.ok,
				() => false,
			);
			if (!healthy) await Bun.sleep(100);
		}
		expect(healthy).toBeTrue();
		child.kill("SIGTERM");
		expect(await child.exited).toBe(0);
		const errors = await new Response(child.stderr).text();
		expect(errors).not.toContain("Shutdown step failed");
		expect(errors).not.toContain("Shutdown deadline reached");
	} finally {
		child.kill("SIGKILL");
	}
}, 30_000);

test("the broker finishes the message in hand and leaves the rest in the queue", async () => {
	// Consumer receipts live in the database.
	const database = new Client({ connectionString: requireFixtureUrl("DATABASE_URL") });
	await database.connect();
	await installContractFixture(
		database,
		await Bun.file(new URL("../../../../packages/sql/out/prisma/contract.json", import.meta.url)).json(),
	);
	await database.end();
	const broker = new RabbitMqBroker(requireFixtureUrl("BROKER_TEST_URL"));
	const next = new RabbitMqBroker(requireFixtureUrl("BROKER_TEST_URL"));
	const event = () =>
		createEventEnvelope({
			aggregateId: "shutdown",
			aggregateType: "test",
			correlationId: "shutdown",
			eventType: "domain.test",
			payload: {},
			userIds: [],
		});
	const handled: string[] = [];
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	await broker.consume("cache-invalidation", async message => {
		started.resolve();
		await release.promise;
		handled.push(message.eventId);
	});
	const [first, second, third] = [event(), event(), event()];
	await broker.publish("zaimu.events", "domain.test", first);
	await started.promise;
	const drained = broker.drain();
	await broker.publish("zaimu.events", "domain.test", second);
	release.resolve();
	await drained;
	await broker.publish("zaimu.events", "domain.test", third);
	await Bun.sleep(300);
	expect(handled).toEqual([first.eventId]);
	await broker.close();

	const remaining = new Set<string>();
	const received = Promise.withResolvers<void>();
	await next.consume("cache-invalidation", async message => {
		remaining.add(message.eventId);
		if (remaining.size === 2) received.resolve();
	});
	await received.promise;
	expect(remaining).toEqual(new Set([second.eventId, third.eventId]));
	await next.drain();
	await next.close();
	await (await import("sql")).closeDatabase();
}, 20_000);

test("polling loops stop at once and do not start after a stop", async () => {
	const signals: AbortSignal[] = [];
	const consumer = new WebhookQueueConsumer(
		{
			delete: async () => {},
			receive: signal => {
				signals.push(signal);
				return new Promise((_, reject) =>
					signal.addEventListener("abort", () => reject(new Error("aborted"))),
				);
			},
		},
		{},
	);
	const publisher = new OutboxPublisher(new RabbitMqBroker("amqp://127.0.0.1:1"));
	let batches = 0;
	publisher.publishBatch = async () => {
		batches++;
		return 0;
	};
	const loops = [consumer.run(), publisher.run(60_000)];
	await Bun.sleep(20);
	const startedAt = performance.now();
	await Promise.all([consumer.stop(), publisher.stop(), ...loops]);
	expect(performance.now() - startedAt).toBeLessThan(1000);
	expect(signals[0]?.aborted).toBeTrue();
	const idle = new OutboxPublisher(new RabbitMqBroker("amqp://127.0.0.1:1"));
	idle.publishBatch = publisher.publishBatch;
	await idle.stop();
	await idle.run();
	expect(batches).toBe(1);
});
