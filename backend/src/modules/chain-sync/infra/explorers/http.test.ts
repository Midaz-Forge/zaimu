import { expect, test } from "bun:test";
import { ExplorerError } from "../../domain/explorer";
import { fakeHttp } from "./fixtures";
import { parseLossless, ResponseTooLarge } from "./http";

const url = "https://explorer.test/api?apikey=SECRET";
const failure = (promise: Promise<unknown>) =>
	promise.then(
		() => null,
		(error: unknown) => error as ExplorerError,
	);

test("integers beyond 2^53 keep every digit", () => {
	expect(parseLossless('{"a":18446744073709551615,"b":12,"c":"1"}')).toEqual({
		a: "18446744073709551615",
		b: 12,
		c: "1",
	});
});

test("temporary failures are retried, honoring Retry-After", async () => {
	const answers = [
		new Response("", { headers: { "retry-after": "7" }, status: 429 }),
		new Response("<html>", { status: 200 }),
		{ ok: true },
	];
	const { http, requests, sleeps } = fakeHttp(() => answers.shift());
	expect(await http.json(url, { spacingMs: 0 })).toEqual({ ok: true });
	expect(requests).toHaveLength(3);
	expect(sleeps).toEqual([7000, 2000]);
	expect(requests[0]!.headers.get("user-agent")).toBe("zaimu");
});

test("retries are bounded and neither the URL nor the key leaks", async () => {
	const { http, requests } = fakeHttp(() => {
		throw new Error(`failed ${url}`);
	});
	const error = await failure(http.json(url, { spacingMs: 0 }));
	expect(error).toBeInstanceOf(ExplorerError);
	expect(error?.retryable).toBe(true);
	expect(`${error?.message} ${error?.stack} ${error?.cause}`).not.toContain("SECRET");
	expect(requests).toHaveLength(4);
});

test("refusals are not retried", async () => {
	for (const status of [400, 401, 403, 404]) {
		const { http, requests } = fakeHttp(() => new Response("{}", { status }));
		expect((await failure(http.json(url, { spacingMs: 0 })))?.retryable).toBe(false);
		expect(requests).toHaveLength(1);
	}
	const { http } = fakeHttp(() => new Response("{}", { status: 404 }));
	expect(await http.json(url, { optional: true, spacingMs: 0 })).toBeNull();
});

test("the size cap stops the read", async () => {
	const { http, requests } = fakeHttp(() => ({ text: "x".repeat(200) }), { maxBytes: 100 });
	expect(await failure(http.json(url, { spacingMs: 0 }))).toBeInstanceOf(ResponseTooLarge);
	expect(requests).toHaveLength(1);
});

test("concurrent requests to one host are spaced", async () => {
	const { http, sleeps } = fakeHttp(() => ({}), { now: () => 1000 });
	await Promise.all([1, 2, 3].map(() => http.json(url, { spacingMs: 350 })));
	await http.json("https://other.test/", { spacingMs: 350 });
	expect(sleeps).toEqual([350, 700]);
});
