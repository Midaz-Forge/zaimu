import { expect, test } from "bun:test";
import { composeOverride, escapeForCompose } from "./secrets-env";

test("compose override keeps newlines, quotes and backslashes and escapes interpolation", () => {
	const key = '-----BEGIN KEY-----\nline "two" \\ end\n-----END KEY-----';
	const override = JSON.parse(
		composeOverride({ backend: { KEY: key, PASSWORD: "p$ss${HOME}" }, frontend: {} }),
	);
	expect(override.services.backend.environment.KEY).toBe(key);
	expect(override.services.backend.environment.PASSWORD).toBe("p$$ss$${HOME}");
	expect(override.services.frontend.environment).toEqual({});
	expect(escapeForCompose("$$")).toBe("$$$$");
});
