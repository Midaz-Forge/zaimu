import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { outputsToEnv, parseDotenv, writeOutputsToSecrets } from "./infra-outputs";

const outputs = {
	queue_url: { value: "https://sqs.us-east-2.amazonaws.com/1/zaimu-staging" },
	region: { value: "us-east-2" },
	webhook_url: { value: "https://staging-webhook.zaimu.me" },
	worker_access_key_id: { value: "AKIAEXAMPLE" },
	worker_secret_access_key: { sensitive: true, value: "secret" },
};

test("maps tofu outputs to the env file", () => {
	expect(outputsToEnv(outputs)).toBe(
		"AWS_ACCESS_KEY_ID=AKIAEXAMPLE\n" +
			"AWS_REGION=us-east-2\n" +
			"AWS_SECRET_ACCESS_KEY=secret\n" +
			"WEBHOOK_QUEUE_URL=https://sqs.us-east-2.amazonaws.com/1/zaimu-staging\n" +
			"WEBHOOK_URL=https://staging-webhook.zaimu.me\n" +
			"WEBHOOK_URL_POLP=https://staging-webhook.zaimu.me/polp\n",
	);
});

test("names every missing output", () => {
	expect(() => outputsToEnv({ webhook_url: outputs.webhook_url })).toThrow(
		"worker_access_key_id, region, worker_secret_access_key, queue_url",
	);
});

test("parses the bootstrap credentials file", () => {
	expect(parseDotenv('R2_ACCESS_KEY_ID=a\nR2_SECRET_ACCESS_KEY="b"\n')).toEqual({
		R2_ACCESS_KEY_ID: "a",
		R2_SECRET_ACCESS_KEY: "b",
	});
});

const available = Boolean(Bun.which("sops") && Bun.which("age-keygen"));

test("writeOutputsToSecrets stores the worker variables in the SopsSecret", () => {
	if (!available) return;
	const directory = mkdtempSync(join(tmpdir(), "zaimu-infra-outputs-"));
	const previous = process.env.SOPS_AGE_KEY_FILE;
	try {
		const keyFile = join(directory, "key.txt");
		Bun.spawnSync(["age-keygen", "-pq=false", "-o", keyFile]);
		const publicKey = Bun.spawnSync(["age-keygen", "-y", keyFile]).stdout.toString().trim();
		writeFileSync(
			join(directory, ".sops.yaml"),
			`creation_rules:\n  - path_regex: staging\\.enc\\.yaml$\n    encrypted_suffix: Templates\n    age: ${publicKey}\n`,
		);
		mkdirSync(join(directory, "infra/secrets"), { recursive: true });
		const secret = join(directory, "infra/secrets/staging.enc.yaml");
		writeFileSync(
			secret,
			'kind: SopsSecret\nmetadata:\n  name: app-env\n  namespace: app-staging\nspec:\n  secretTemplates:\n    - name: app-env\n      stringData:\n        # queue URL\n        WEBHOOK_QUEUE_URL: ""\n',
		);
		const env = { ...process.env, SOPS_AGE_KEY_FILE: keyFile };
		expect(
			Bun.spawnSync(["sops", "encrypt", "--in-place", secret], { cwd: directory, env }).exitCode,
		).toBe(0);
		process.env.SOPS_AGE_KEY_FILE = keyFile;
		expect(
			writeOutputsToSecrets(directory, "staging", {
				AWS_ACCESS_KEY_ID: "AKIAEXAMPLE",
				AWS_REGION: "us-east-2",
				AWS_SECRET_ACCESS_KEY: "secret",
				WEBHOOK_QUEUE_URL: "https://sqs.example/queue",
			}),
		).toEqual([
			"infra/secrets/staging.enc.yaml (AWS_ACCESS_KEY_ID, AWS_REGION, AWS_SECRET_ACCESS_KEY, WEBHOOK_QUEUE_URL)",
		]);
		const decrypted = Bun.spawnSync(["sops", "decrypt", "--output-type", "yaml", secret], {
			cwd: directory,
			env,
		}).stdout.toString();
		expect(decrypted).toContain("AWS_ACCESS_KEY_ID: AKIAEXAMPLE");
		expect(decrypted).toContain("# queue URL");
		expect(decrypted).toContain("WEBHOOK_QUEUE_URL: https://sqs.example/queue");
		expect(decrypted).toContain("namespace: app-staging");
	} finally {
		if (previous === undefined) delete process.env.SOPS_AGE_KEY_FILE;
		else process.env.SOPS_AGE_KEY_FILE = previous;
		rmSync(directory, { force: true, recursive: true });
	}
});
