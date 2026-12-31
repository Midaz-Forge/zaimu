import { expect, test } from "bun:test";
import { buildSopsSecret, decodeSecretData } from "./sops-import-live-secret";

test("decodes base64 data and emits sorted, JSON-quoted keys", () => {
	const data = decodeSecretData(
		JSON.stringify({
			data: { A: Buffer.from("x").toString("base64"), B: Buffer.from('a"\nb').toString("base64") },
		}),
	);

	expect(data).toEqual({ A: "x", B: 'a"\nb' });
	const yaml = buildSopsSecret(data, "zaimu-prod");
	expect(yaml).toContain('        A: "x"\n        B: "a\\"\\nb"');
	expect(yaml.indexOf("        A:")).toBeLessThan(yaml.indexOf("        B:"));
	expect(yaml).toContain("metadata:\n  name: zaimu-env\n  namespace: zaimu-prod\n");
	expect(buildSopsSecret(data)).not.toContain("namespace:");
});
