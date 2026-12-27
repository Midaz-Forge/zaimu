import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createHmac } from "node:crypto";
import nodemailer from "nodemailer";
import { Client } from "pg";
import { VERIFIED_IP_HEADER } from "~/shared/infra/elysia/client-ip";
import { installContractFixture } from "../../../../../packages/sql/tests/contract-fixture";
import { requireFixtureUrl } from "../../../../../scripts/testing/fixture";

const url = requireFixtureUrl("DATABASE_URL");
const password = "Primeira-senha-123";
const sent: { subject: string; text: string; to: string }[] = [];

let auth: typeof import("../auth").auth;
let storage: typeof import("../secondary-storage").authSecondaryStorage;
let closeDatabase: typeof import("~/shared/infra/sql").closeDatabase;
let transport: { mockRestore(): void };
let client = 0;

/** Every request comes from a different client, so the per-client rate limit does not mask the rules. */
const post = (path: string, body: object, cookie?: string) =>
	storage.mutate(() =>
		auth.handler(
			new Request(`http://127.0.0.1:3333/api/auth${path}`, {
				body: JSON.stringify(body),
				headers: {
					"content-type": "application/json",
					...(cookie ? { cookie } : {}),
					origin: "http://127.0.0.1:5173",
					[VERIFIED_IP_HEADER]: `10.0.${Math.floor(++client / 250)}.${client % 250}`,
				},
				method: "POST",
			}),
		),
	);
/** A browser cookie jar: later Set-Cookie headers replace earlier ones, expired ones are dropped. */
const jar = new Map<string, string>();
const store = (response: Response) => {
	for (const header of response.headers.getSetCookie()) {
		const [pair] = header.split(";");
		const name = pair.slice(0, pair.indexOf("="));
		if (/max-age=0/i.test(header)) jar.delete(name);
		else jar.set(name, pair.slice(pair.indexOf("=") + 1));
	}
	return response;
};
const cookies = () => [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
const get = (path: string) =>
	storage.mutate(() =>
		auth.handler(
			new Request(`http://127.0.0.1:3333/api/auth${path}`, {
				headers: {
					cookie: cookies(),
					origin: "http://127.0.0.1:5173",
					[VERIFIED_IP_HEADER]: `10.1.${Math.floor(++client / 250)}.${client % 250}`,
				},
			}),
		),
	);
const lastCode = () => sent.at(-1)?.text.match(/\b\d{6}\b/)?.[0] ?? "";
const wrongCode = (code: string) => (code === "000000" ? "111111" : "000000");
const errorCode = async (response: Response) => ((await response.json()) as { code?: string }).code;

beforeAll(async () => {
	const database = new Client({ connectionString: url });
	await database.connect();
	await installContractFixture(
		database,
		await Bun.file(
			new URL("../../../../../packages/sql/out/prisma/contract.json", import.meta.url),
		).json(),
	);
	await database.end();
	process.env.REDIS_URL = requireFixtureUrl("CACHE_TEST_REDIS_URL");
	transport = spyOn(nodemailer, "createTransport").mockImplementation((() => ({
		sendMail: async (message: (typeof sent)[number]) => sent.push(message),
	})) as never);
	({ auth } = await import("../auth"));
	({ authSecondaryStorage: storage } = await import("../secondary-storage"));
	({ closeDatabase } = await import("~/shared/infra/sql"));
	await storage.connect();
});

afterAll(async () => {
	transport?.mockRestore();
	await closeDatabase?.();
});

const register = async (email: string) => {
	await post("/sign-up/email", { email, name: email, password });
	await post("/email-otp/verify-email", { email, otp: lastCode() });
};
const accounts = async () =>
	((await (await get("/device-accounts/list")).json()) as { user: { email: string } }[])
		.map(item => item.user.email)
		.sort();

describe("várias contas no mesmo dispositivo", () => {
	test("entrar em outra conta mantém a anterior na lista", async () => {
		await register("a@example.com");
		await register("b@example.com");
		store(await post("/sign-in/email", { email: "a@example.com", password }, cookies()));
		expect(await accounts()).toEqual(["a@example.com"]);
		store(await post("/sign-in/email", { email: "b@example.com", password }, cookies()));
		expect(await accounts()).toEqual(["a@example.com", "b@example.com"]);
	});

	test("sessão aberta antes do multi-session é adotada ao listar", async () => {
		jar.clear();
		store(await post("/sign-in/email", { email: "a@example.com", password }));
		for (const name of [...jar.keys()]) if (name.includes("_multi-")) jar.delete(name);
		store(await get("/device-accounts/list"));
		store(await post("/sign-in/email", { email: "b@example.com", password }, cookies()));
		expect(await accounts()).toEqual(["a@example.com", "b@example.com"]);
	});
});

describe("segredo versionado", () => {
	/** The value `BETTER_AUTH_SECRET` had before it became `BETTER_AUTH_SECRETS=1:<value>`. */
	const previousSecret = () => process.env.BETTER_AUTH_SECRETS!.replace(/^1:/, "");

	test("um cookie assinado com o segredo único anterior continua válido", async () => {
		jar.clear();
		await register("versioned@example.com");
		store(await post("/sign-in/email", { email: "versioned@example.com", password }));
		const name = [...jar.keys()].find(key => key.endsWith(".session_token"))!;
		const token = decodeURIComponent(jar.get(name)!).split(".")[0]!;
		const session = async (secret: string) => {
			jar.clear();
			const signature = createHmac("sha256", secret).update(token).digest("base64");
			jar.set(name, encodeURIComponent(`${token}.${signature}`));
			return (await (await get("/get-session")).json()) as { user: { email: string } } | null;
		};
		expect((await session(previousSecret()))?.user.email).toBe("versioned@example.com");
		expect(await session("another-secret-with-at-least-32-characters")).toBeNull();
	});

	test("as chaves do Redis continuam derivadas do segredo sem a versão", async () => {
		const { cacheKey } = await import("~/shared/infra/service-namespace");
		await storage.run(() => storage.set("versioned-key", "value"));
		const digest = createHmac("sha256", previousSecret()).update("versioned-key").digest("hex");
		expect(await storage.client.exists(cacheKey(`auth:entry:${digest}`))).toBeTrue();
	});

	test("um valor ausente ou sem versão falha com a causa", async () => {
		const { currentAuthSecret } = await import("../auth-secrets");
		expect(currentAuthSecret("2:new:value, 1:old")).toBe("new:value");
		for (const invalid of ["", "no-version", "1:", "v1:secret"])
			expect(() => currentAuthSecret(invalid)).toThrow("BETTER_AUTH_SECRETS is required");
	});
});
