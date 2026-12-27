import { afterAll, beforeAll, expect, test } from "bun:test";
import { Client } from "pg";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const database = new Client({ connectionString: requireFixtureUrl("DATABASE_URL") });
const password = "Primeira-senha-123";
let app: typeof import("~/shared/infra/elysia").app;
let createClientIp: typeof import("~/shared/infra/elysia/client-ip").createClientIp;
let VERIFIED_IP_HEADER: string;

beforeAll(async () => {
	await database.connect();
	await installContractFixture(
		database,
		await Bun.file(
			new URL("../../../../../packages/sql/out/prisma/contract.json", import.meta.url),
		).json(),
	);
	process.env.REDIS_URL = requireFixtureUrl("CACHE_TEST_REDIS_URL");
	process.env.TRUSTED_PROXIES = "127.0.0.1";
	// Read when the module loads, so it is imported only after the variable is set.
	({ createClientIp, VERIFIED_IP_HEADER } = await import("~/shared/infra/elysia/client-ip"));
	({ app } = await import("~/shared/infra/elysia"));
	app.listen({ hostname: "127.0.0.1", port: 0 });
});
afterAll(async () => {
	await app?.stop(true);
	await (await import("~/shared/infra/sql")).closeDatabase();
	await database.end();
});

const resolve = (
	peer: string,
	headers: Record<string, string>,
	trustedProxies = "",
	header = "x-forwarded-for",
) =>
	createClientIp({ header, trustedProxies })(new Request("http://localhost", { headers }), {
		requestIP: () => ({ address: peer }),
	});

test("forwarding headers are believed only from trusted proxies, from the right", () => {
	const forwarded = { "x-forwarded-for": "1.1.1.1, 203.0.113.7, 10.42.0.9" };
	expect(resolve("198.51.100.4", forwarded)).toBe("198.51.100.4");
	expect(resolve("198.51.100.4", forwarded, "10.42.0.0/16")).toBe("198.51.100.4");
	expect(resolve("::ffff:10.42.0.1", forwarded, "10.42.0.0/16")).toBe("203.0.113.7");
	expect(resolve("10.42.0.1", { "x-forwarded-for": "junk" }, "10.42.0.0/16")).toBe("10.42.0.1");
	const cloudflare = { ...forwarded, "cf-connecting-ip": "192.0.2.5" };
	expect(resolve("10.42.0.1", cloudflare, "10.42.0.0/16", "cf-connecting-ip")).toBe("192.0.2.5");
	expect(resolve("198.51.100.4", cloudflare, "10.42.0.0/16", "cf-connecting-ip")).toBe("198.51.100.4");
	for (const invalid of ["10.0.0.0/33", "proxy.local", "10.0.0.0/8/8", "10.0.0.0/"])
		expect(() => resolve("10.0.0.1", {}, invalid)).toThrow("Invalid TRUSTED_PROXIES");
});

test("sessions record the address the server resolved, never one the client supplies", async () => {
	const origin = `http://127.0.0.1:${app.server?.port}/api/auth`;
	const email = "client-ip@example.com";
	const post = (path: string, headers: Record<string, string>) =>
		fetch(origin + path, {
			body: JSON.stringify({ email, name: email, password }),
			headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173", ...headers },
			method: "POST",
		});
	await post("/sign-up/email", {});
	await database.query('UPDATE "user" SET "emailVerified" = true WHERE email = $1', [email]);
	const sessionAddress = async (headers: Record<string, string>) => {
		const response = await post("/sign-in/email", { [VERIFIED_IP_HEADER]: "198.51.100.99", ...headers });
		expect(response.status).toBe(200);
		const cookie = response.headers
			.getSetCookie()
			.map(value => value.split(";")[0])
			.join("; ");
		const session = await fetch(`${origin}/get-session`, { headers: { cookie } });
		return ((await session.json()) as { session: { ipAddress: string } }).session.ipAddress;
	};
	expect(await sessionAddress({ "x-forwarded-for": "1.1.1.1, 203.0.113.7" })).toBe("203.0.113.7");
	expect(await sessionAddress({})).toBe("127.0.0.1");
});
