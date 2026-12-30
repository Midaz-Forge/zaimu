import amqp, { type ChannelModel } from "amqplib";
import { RedisClient } from "bun";
import pg from "pg";
import { queueNames } from "../src/shared/infra/broker/topology";
import { brokerQueue } from "../src/shared/infra/service-namespace";

// Run from backend so it resolves backend dependencies; the variables come from the service's own environment.
// Optional arguments select the checks to run (default: all), so each development service probes only what it uses.
const timeoutMs = 5000;

async function withBroker(use: (connection: ChannelModel) => Promise<unknown>) {
	const connection = await amqp.connect(process.env.RABBITMQ_URL ?? "amqp://localhost:5672", {
		timeout: timeoutMs,
	});
	connection.on("error", () => {});
	try {
		await use(connection);
	} finally {
		await connection.close();
	}
}

async function http(url: string) {
	const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
	await response.body?.cancel();
	if (!response.ok) throw new Error("Unexpected HTTP status");
}

const checks: Record<string, () => Promise<unknown>> = {
	api: () => http(`http://127.0.0.1:${process.env.PORT || 3333}/health`),
	// The worker has no port to probe: a process that failed to reload stays up without consuming anything.
	consumers: () =>
		withBroker(async connection => {
			const channel = await connection.createChannel();
			channel.on("error", () => {});
			for (const name of queueNames) {
				const { consumerCount } = await channel.checkQueue(brokerQueue(name));
				if (consumerCount === 0) throw new Error("Queue without consumers");
			}
		}),
	postgres: async () => {
		if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
		const client = new pg.Client({
			connectionString: process.env.DATABASE_URL,
			connectionTimeoutMillis: timeoutMs,
			query_timeout: timeoutMs,
			statement_timeout: timeoutMs,
		});
		try {
			await client.connect();
			await client.query("SELECT 1");
		} finally {
			await client.end();
		}
	},
	rabbitmq: () => withBroker(async () => {}),
	redis: async () => {
		if (!process.env.REDIS_URL) throw new Error("REDIS_URL is required");
		const client = new RedisClient(process.env.REDIS_URL, {
			autoReconnect: false,
			connectionTimeout: timeoutMs,
		});
		try {
			await client.connect();
			if ((await client.send("PING", [])) !== "PONG") throw new Error("Unexpected Redis response");
		} finally {
			client.close();
		}
	},
};

const requested = process.argv.slice(2);
const unknown = requested.filter(name => !(name in checks));
if (unknown.length > 0) {
	console.error(`Unknown checks: ${unknown.join(", ")}`);
	process.exit(2);
}
const selected = Object.entries(checks).filter(
	([name]) => requested.length === 0 || requested.includes(name),
);

// Bound the whole probe, including protocol handshakes and resource cleanup.
const results: Record<string, string> = {};
const deadline = setTimeout(() => {
	for (const [name] of selected) results[name] ??= "timeout";
	console.log(JSON.stringify(results));
	process.exit(1);
}, timeoutMs + 1000);

await Promise.all(
	selected.map(async ([name, check]) => {
		try {
			await check();
			results[name] = "ok";
		} catch {
			// Driver errors can contain credentials or connection URLs.
			results[name] = "failed";
		}
	}),
);
clearTimeout(deadline);
console.log(JSON.stringify(results));
process.exit(Object.values(results).every(status => status === "ok") ? 0 : 1);
