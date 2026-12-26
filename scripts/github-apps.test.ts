import { expect, test } from "bun:test";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { type AppName, APPS, appToken, hasVariable, manifestFor, variablesOf } from "./github-apps";

const repository = { name: "zaimu", owner: "Acme" };

test("apps are private, receive no events and ask only for what their job uses", () => {
	for (const app of Object.keys(APPS) as AppName[]) {
		const manifest = manifestFor(app, repository, "http://localhost:1/callback");
		expect(manifest).toMatchObject({ default_events: [], name: `zaimu-${app}`, public: false });
		expect(manifest.name.length).toBeLessThanOrEqual(34);
	}
	expect(APPS.release.permissions).toEqual({ contents: "write" });
	expect(APPS["ai-workflows"].permissions).toEqual({ contents: "write", pull_requests: "write" });
});

test("the stored names are the bootstrap variables, found without decrypting", async () => {
	expect(variablesOf("ai-workflows")).toEqual({
		id: "TF_VAR_ai_workflows_app_id",
		key: "TF_VAR_ai_workflows_app_private_key",
	});
	const declared = await Bun.file(`${import.meta.dir}/../infra/cloud/bootstrap/variables.tf`).text();
	for (const app of Object.keys(APPS) as AppName[])
		for (const name of Object.values(variablesOf(app)))
			expect(declared).toContain(`variable "${name.replace("TF_VAR_", "")}"`);
	expect(hasVariable("TF_VAR_a_id=ENC[x]\n", "TF_VAR_a_id")).toBe(true);
	expect(hasVariable("TF_VAR_a_id_old=ENC[x]\n", "TF_VAR_a_id")).toBe(false);
});

test("the app token is a valid RS256 JWT within GitHub's ten minutes", () => {
	const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
	const pem = privateKey.export({ format: "pem", type: "pkcs1" }).toString();
	const [header, payload, signature] = appToken(42, pem, 1000).split(".") as [string, string, string];
	const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
	expect(claims).toEqual({ exp: 1540, iat: 940, iss: "42" });
	expect(
		createVerify("RSA-SHA256").update(`${header}.${payload}`).verify(publicKey, signature, "base64url"),
	).toBe(true);
});
