import { afterEach, beforeEach, expect, test } from "bun:test";
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const applied = JSON.stringify({
	queue_url: { value: "https://sqs.example.com/queue" },
	region: { value: "us-east-2" },
	webhook_url: { value: "https://webhook.example.com" },
	worker_access_key_id: { value: "AKIAEXAMPLE" },
	worker_secret_access_key: { value: "do-not-print" },
});

let root: string;

// The real scripts run from a throwaway checkout, with `tofu` and the secrets wrapper replaced: nothing reaches a remote state.
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "bootstrap-"));
	mkdirSync(join(root, "scripts"));
	mkdirSync(join(root, "bin"));
	for (const name of ["bootstrap.ts", "infra-outputs.ts"]) {
		cpSync(join(import.meta.dir, "..", name), join(root, "scripts", name));
	}
	writeFileSync(
		join(root, "scripts/with-secrets.ts"),
		'const command = process.argv.slice(process.argv.indexOf("--") + 1);\n' +
			'process.exit(Bun.spawnSync(command, { stderr: "inherit", stdout: "inherit" }).exitCode);\n',
	);
	const tofu = join(root, "bin/tofu");
	writeFileSync(
		tofu,
		`#!/bin/sh
case "$1 $2" in
	*"/bootstrap apply") exit "$APPLY_STATUS" ;;
	*"/staging output") echo '${applied}' ;;
	*"/prod output") echo '{}' ;;
esac
`,
	);
	chmodSync(tofu, 0o755);
	const gh = join(root, "bin/gh");
	writeFileSync(
		gh,
		'#!/bin/sh\n[ "$*" = "variable get INFRA_ROLE_ARN" ] && echo arn:aws:iam::1:role/test-infra\n',
	);
	chmodSync(gh, 0o755);
});

afterEach(() => rmSync(root, { force: true, recursive: true }));

function run(script: string, args: string[], applyStatus = 0) {
	const result = Bun.spawnSync([process.execPath, join(root, "scripts", script), ...args], {
		cwd: root,
		env: {
			...process.env,
			APPLY_STATUS: String(applyStatus),
			AWS_ACCESS_KEY_ID: "test",
			PATH: `${join(root, "bin")}:${process.env.PATH}`,
			R2_ACCESS_KEY_ID: "test",
			R2_ENDPOINT: "https://r2.example.com",
			R2_SECRET_ACCESS_KEY: "test",
			TOFU_STATE_BUCKET: "test",
		},
	});
	return { output: `${result.stdout}${result.stderr}`, status: result.exitCode };
}

const saved = (name: string) => join(root, "tmp/infra", `${name}.env`);

for (const command of ["apply", "adopt"]) {
	test(`${command} saves the outputs without printing them and skips environments not applied yet`, () => {
		const { output, status } = run("bootstrap.ts", [command, "--no-keys", "--no-apps"]);
		expect(output).toContain("prod: not applied yet, skipped");
		expect(output).not.toContain("do-not-print");
		expect(status).toBe(0);
		expect(readFileSync(saved("staging"), "utf8")).toContain("AWS_SECRET_ACCESS_KEY=do-not-print");
		expect(existsSync(saved("prod"))).toBe(false);
		expect(output).not.toContain("arn:aws");
		expect(readFileSync(saved("bootstrap"), "utf8")).toBe(
			"INFRA_ROLE_ARN=arn:aws:iam::1:role/test-infra\n",
		);
	});
}

test("a failed apply keeps its status and saves nothing", () => {
	expect(run("bootstrap.ts", ["apply", "--no-keys", "--no-apps"], 3).status).toBe(3);
	expect(existsSync(saved("staging"))).toBe(false);
});

test("plan saves nothing", () => {
	expect(run("bootstrap.ts", ["plan"]).status).toBe(0);
	expect(existsSync(saved("staging"))).toBe(false);
});

test("bootstrap can be saved on its own", () => {
	expect(run("infra-outputs.ts", ["bootstrap"]).status).toBe(0);
	expect(existsSync(saved("bootstrap"))).toBe(true);
	expect(existsSync(saved("staging"))).toBe(false);
});

test("asking for an environment that was not applied fails", () => {
	const { output, status } = run("infra-outputs.ts", ["prod"]);
	expect(output).toContain("missing tofu outputs");
	expect(status).toBe(1);
});

// `aws` fails as it does without a session or an MFA code; every call is recorded.
function runWithoutAws(...args: string[]) {
	const module = join(root, "infra/cloud/bootstrap");
	mkdirSync(module, { recursive: true });
	writeFileSync(
		join(module, "main.tf"),
		'data "aws_caller_identity" "current" {}\nresource "aws_iam_role" "infra" {\n}\nresource "github_actions_secret" "x" {\n}\n',
	);
	const calls = join(root, "calls");
	writeFileSync(calls, "");
	for (const [name, status] of [
		["aws", 255],
		["tofu", 0],
	] as const) {
		writeFileSync(
			join(root, "bin", name),
			`#!/bin/sh\necho "${name} $*" >> "${calls}"\nexit ${status}\n`,
		);
		chmodSync(join(root, "bin", name), 0o755);
	}
	const { AWS_ACCESS_KEY_ID: _, ...env } = process.env;
	const result = Bun.spawnSync(
		[process.execPath, join(root, "scripts/bootstrap.ts"), ...args, "--no-keys", "--no-apps"],
		{ cwd: root, env: { ...env, PATH: `${join(root, "bin")}:${process.env.PATH}` } },
	);
	return { calls: readFileSync(calls, "utf8"), status: result.exitCode, stderr: `${result.stderr}` };
}

const withoutAws = "bootstrap apply -exclude=data.aws_caller_identity.current -exclude=aws_iam_role.infra\n";

test("apply without AWS credentials warns in red and leaves the AWS resources out", () => {
	const { calls, stderr } = runWithoutAws("apply");
	expect(calls).toMatch(/^aws /m);
	expect(calls).toContain(withoutAws);
	expect(stderr).toContain("\x1b[31mbootstrap: could not get AWS credentials");
});

test("--no-aws leaves the AWS resources out without trying to log in", () => {
	const { calls } = runWithoutAws("apply", "--no-aws");
	expect(calls).not.toMatch(/^aws /m);
	expect(calls).toContain(withoutAws);
});

test("adopt still needs AWS", () => {
	const { calls, status } = runWithoutAws("adopt");
	expect(status).toBe(255);
	expect(calls).not.toMatch(/^tofu /m);
	expect(runWithoutAws("adopt", "--no-aws").status).toBe(2);
});
