import { expect, test } from "bun:test";
import { t } from "elysia";
import { OpenAiProvider } from "./OpenAiProvider";

test("the base URL points the adapter at a compatible gateway", async () => {
	const urls: string[] = [];
	const bodies: { stream?: boolean }[] = [];
	const transport = (async (url: string, init: RequestInit) => {
		urls.push(url);
		bodies.push(JSON.parse(String(init.body)));
		return Response.json({
			output: [{ content: [{ text: '{"ok":true}', type: "output_text" }], type: "message" }],
			status: "completed",
		});
	}) as unknown as typeof fetch;
	const config = { apiKey: "test", fetch: transport, models: { fast: "f", smart: "s" } };
	const request = {
		input: "x",
		maxOutputTokens: 10,
		schema: t.Object({ ok: t.Boolean() }),
		system: "s",
		task: "MERCHANT_NORMALIZATION" as const,
		tier: "fast" as const,
	};
	for (const baseUrl of [undefined, "http://gateway:20128/v1/"])
		expect((await new OpenAiProvider({ ...config, baseUrl }).generateObject(request)).data).toEqual({
			ok: true,
		});
	expect(urls).toEqual(["https://api.openai.com/v1/responses", "http://gateway:20128/v1/responses"]);
	expect(bodies.every(body => body.stream === false)).toBe(true);
});
