import { expect, test } from "bun:test";
import { createVerify, generateKeyPairSync } from "node:crypto";
import {
	type AppName,
	APPS,
	appToken,
	decodePng,
	hasVariable,
	logoBackground,
	logoInstructions,
	manifestFor,
	missingApps,
	variablesOf,
} from "./github-apps";

const repository = { name: "zaimu", owner: "Acme" };

test("apps are private, receive no events and ask only for what their job uses", () => {
	for (const app of Object.keys(APPS) as AppName[]) {
		const manifest = manifestFor(app, repository, "http://localhost:1/callback");
		expect(manifest).toMatchObject({ default_events: [], name: `zaimu-${app}`, public: false });
		expect(manifest.name.length).toBeLessThanOrEqual(34);
	}
	expect(APPS.release.permissions).toEqual({ contents: "write" });
	expect(APPS.workflows.permissions).toEqual({ contents: "write", pull_requests: "write" });
});

test("the stored names are the bootstrap variables, found without decrypting", async () => {
	expect(variablesOf("workflows")).toEqual({
		id: "TF_VAR_workflows_app_id",
		key: "TF_VAR_workflows_app_private_key",
	});
	const declared = await Bun.file(`${import.meta.dir}/../infra/cloud/bootstrap/variables.tf`).text();
	for (const app of Object.keys(APPS) as AppName[])
		for (const name of Object.values(variablesOf(app)))
			expect(declared).toContain(`variable "${name.replace("TF_VAR_", "")}"`);
	expect(hasVariable("TF_VAR_a_id=ENC[x]\n", "TF_VAR_a_id")).toBe(true);
	expect(hasVariable("TF_VAR_a_id_old=ENC[x]\n", "TF_VAR_a_id")).toBe(false);
	expect(missingApps("")).toEqual(["release", "workflows"]);
	expect(missingApps("TF_VAR_release_app_id=ENC[x]\n")).toEqual(["workflows"]);
	expect(missingApps("TF_VAR_release_app_id=ENC[x]\nTF_VAR_workflows_app_id=ENC[x]\n")).toEqual([]);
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

const OPAQUE = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFUlEQVR4nGP0D97+nwEJMCFziBMAAJmeAmA/Qk18AAAAAElFTkSuQmCC",
	"base64",
);
const ROUNDED = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAIUlEQVR4nGNkYGBgEFAw+A+iQYAJmQMWQOZgCHx4cIERAJ1KBWfwdlxOAAAAAElFTkSuQmCC",
	"base64",
);
test("the badge colour is the icon's own edge, whether or not its corners are transparent", () => {
	expect(logoBackground(OPAQUE)).toBe("#4F53B7");
	expect(logoBackground(ROUNDED)).toBe("#102030");
	expect(decodePng(OPAQUE).pixels[0]).toEqual([79, 83, 183, 255]);
	expect(decodePng(ROUNDED).pixels[0]).toEqual([0, 0, 0, 0]);
});

test("the logo is uploaded on the settings page of the app, in the account that owns it", () => {
	const personal = logoInstructions("https://github.com/settings/apps/new", "example-release", {
		background: "#4F53B7",
		path: "/repo/icon.png",
	});
	expect(personal).toContain("https://github.com/settings/apps/example-release ");
	expect(personal).toContain("Logo: /repo/icon.png");
	expect(personal).toContain("Badge background color: #4F53B7");
	const organization = logoInstructions(
		"https://github.com/organizations/Acme/settings/apps/new",
		"example-workflows",
		{ path: "/repo/icon.png (missing: add a square PNG, at least 200x200)" },
	);
	expect(organization).toContain("https://github.com/organizations/Acme/settings/apps/example-workflows ");
	expect(organization).toContain("missing: add a square PNG");
	expect(organization).toContain("Badge background color: the icon's own background colour.");
});
