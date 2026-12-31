import { expect, test } from "bun:test";
import { parseEnvironment, secretPath, sopsSecretData } from "./deploy-env";

test("parses the required environment flag and rejects anything else", () => {
	expect(parseEnvironment(["--env", "prod"])).toBe("prod");
	expect(parseEnvironment(["--env=staging"])).toBe("staging");
	expect(() => parseEnvironment([])).toThrow("--env");
	expect(() => parseEnvironment(["--env", "dev"])).toThrow("--env");
	expect(() => parseEnvironment(["--env", "prod", "extra"])).toThrow("unknown argument");
});

test("points at the shared secret of the environment", () => {
	expect(secretPath("staging")).toBe("infra/secrets/staging.enc.yaml");
	expect(secretPath("prod")).toBe("infra/secrets/prod.enc.yaml");
});

test("reads every template's stringData, keeping empty values", () => {
	const data = sopsSecretData({
		spec: {
			secretTemplates: [
				{ name: "zaimu-env", stringData: { A: "one", B: "two", EMPTY: "" } },
				{ name: "other", stringData: { C: "three" } },
			],
		},
	});
	expect(data).toEqual({ A: "one", B: "two", C: "three", EMPTY: "" });
	expect(() => sopsSecretData({})).toThrow("missing spec.secretTemplates");
	expect(() => sopsSecretData({ spec: { secretTemplates: [{ stringData: { A: 1 } }] } })).toThrow(
		"A in the SopsSecret must be a string",
	);
	expect(() => sopsSecretData({ spec: { secretTemplates: [{ stringData: {} }] } })).toThrow(
		"no stringData",
	);
});
