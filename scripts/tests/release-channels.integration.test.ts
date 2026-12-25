import { afterAll, describe, expect, test } from "bun:test";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const script = (name: string) => join(root, ".github/scripts", name);
const folders: string[] = [];

function sandbox() {
	const folder = mkdtempSync(join(tmpdir(), "release-channels-"));
	folders.push(folder);
	return folder;
}

function run(command: string[], cwd: string, env: Record<string, string> = {}) {
	const result = Bun.spawnSync(command, {
		cwd,
		env: { HOME: cwd, PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: "1", ...env },
		stderr: "pipe",
		stdout: "pipe",
	});
	return { code: result.exitCode, output: `${result.stdout}${result.stderr}` };
}

afterAll(() => {
	for (const folder of folders) rmSync(folder, { force: true, recursive: true });
});

function plan(channel: "nightly" | "stable", runNumber: number) {
	const folder = sandbox();
	const output = join(folder, "output");
	const result = run(["python3", script("plan-cd.py")], root, {
		CD_MODE: "apps",
		CHANNEL: channel,
		GITHUB_OUTPUT: output,
		// No GitHub access: nightly plans must not depend on which releases exist.
		GITHUB_REPOSITORY: "example/app",
		GITHUB_RUN_NUMBER: String(runNumber),
		GITHUB_SHA: "0".repeat(40),
		GITHUB_STEP_SUMMARY: join(folder, "summary"),
		PUBLISH: String(channel === "nightly"),
	});
	if (result.code !== 0) throw new Error(result.output);
	return Object.fromEntries(
		readFileSync(output, "utf8")
			.trim()
			.split("\n")
			.map(line => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
	);
}

describe("release channels", () => {
	test("nightly versions are independent of the next release and always move on to it", () => {
		const nightly = plan("nightly", 14);
		expect(nightly.version).toBe("0.0.0-nightly.14");
		expect(JSON.parse(nightly.matrix)).not.toHaveLength(0);
		expect(Bun.semver.order(nightly.version, "0.0.0-nightly.9")).toBe(1);
		for (const stable of ["0.0.1", "0.1.0", "0.1.1", "0.2.0", "1.0.0"])
			expect(Bun.semver.order(stable, nightly.version)).toBe(1);
	});

	test("build numbers follow the clock, not each workflow's own run counter", () => {
		const nightly = Number(plan("nightly", 5000).build);
		const stable = Number(plan("stable", 1).build);
		expect(stable).toBeGreaterThanOrEqual(nightly);
		expect(Math.abs(stable - Date.now() / 10_000)).toBeLessThan(6);
		expect(stable).toBeLessThan(2_100_000_000);
	});

	test("the release manifest carries the Android builds next to the desktop ones", () => {
		const folder = sandbox();
		const variant = { slug: "", suffix: "" };
		const artifact = (platform: string, asset: string, platforms: object) => {
			const base = join(folder, "downloaded", `app-${platform}`);
			mkdirSync(join(base, "release"), { recursive: true });
			writeFileSync(join(base, "release", asset), asset);
			writeFileSync(
				join(base, "metadata.json"),
				JSON.stringify({ commit: "abc", platform, signed: true, variant: "", version: "1.2.3" }),
			);
			writeFileSync(join(base, "updater.json"), JSON.stringify({ platforms, version: "1.2.3" }));
		};
		artifact("linux", "app.AppImage", { "linux-x86_64": { asset: "app.AppImage", signature: "sig" } });
		artifact("android", "arm64.apk", {
			"android-aarch64": { asset: "arm64.apk", sha256: "aa", signature: "", versionCode: 7 },
		});
		const result = run(["python3", script("prepare-release.py")], folder, {
			EXPECTED_VERSION: "1.2.3",
			GITHUB_REPOSITORY: "example/app",
			GITHUB_SHA: "abc",
			MATRIX: JSON.stringify([
				{ platform: "linux", variant },
				{ platform: "android", variant },
			]),
			RELEASE_TAG: "v1.2.3",
		});
		expect(result.output).toBe("");
		const manifest = JSON.parse(
			readFileSync(join(folder, "release-assets/updater-default.json"), "utf8"),
		);
		const url = "https://github.com/example/app/releases/download/v1.2.3";
		expect(manifest.version).toBe("1.2.3");
		expect(manifest.platforms).toEqual({
			"android-aarch64": { sha256: "aa", signature: "", url: `${url}/arm64.apk`, versionCode: 7 },
			"linux-x86_64": { signature: "sig", url: `${url}/app.AppImage` },
		});
	});
});

describe("release version", () => {
	test("the version chosen for a release reaches every file, including the one the app plan reads", () => {
		const folder = sandbox();
		const listed = run(
			["git", "ls-files", "*package.json", "*tauri.conf.json", "*Cargo.toml", "*Cargo.lock"],
			root,
		);
		for (const file of listed.output.trim().split("\n")) {
			mkdirSync(dirname(join(folder, file)), { recursive: true });
			copyFileSync(join(root, file), join(folder, file));
		}
		expect(run(["python3", script("set-version.py"), "7.8.9"], folder).code).toBe(0);
		for (const file of ["branding/defaults/tauri.conf.json", "frontend/src-tauri/tauri.conf.json"])
			if (existsSync(join(folder, file)))
				expect(JSON.parse(readFileSync(join(folder, file), "utf8")).version).toBe("7.8.9");
	});
});

describe("Android signing certificate", () => {
	const folder = sandbox();
	const keystore = (name: string) => {
		const files = {
			cert: join(folder, `${name}.pem`),
			key: join(folder, `${name}.key`),
			p12: join(folder, `${name}.p12`),
		};
		const commands = [
			[
				"req",
				"-x509",
				"-newkey",
				"rsa:2048",
				"-nodes",
				"-subj",
				`/CN=${name}`,
				"-keyout",
				files.key,
				"-out",
				files.cert,
			],
			[
				"pkcs12",
				"-export",
				"-name",
				"release",
				"-passout",
				"pass:secret",
				"-inkey",
				files.key,
				"-in",
				files.cert,
				"-out",
				files.p12,
			],
		];
		for (const command of commands)
			if (run(["openssl", ...command], folder).code !== 0)
				throw new Error(`openssl ${command[0]} failed`);
		return readFileSync(files.p12).toString("base64");
	};
	const original = keystore("original");
	const check = (store: string, channel: string, command = "check") =>
		run(["python3", script("android-certificate.py"), command], folder, {
			ANDROID_KEY_ALIAS: "Release",
			ANDROID_KEYSTORE_BASE64: store,
			ANDROID_KEYSTORE_PASSWORD: "secret",
			CHANNEL: channel,
		});

	test("an unpinned certificate stops stable and only warns on nightly", () => {
		expect(check(original, "stable").code).toBe(1);
		const nightly = check(original, "nightly");
		expect(nightly.code).toBe(0);
		expect(nightly.output).toContain("::warning::");
	});

	test("a pinned certificate accepts the same key and rejects another one on every channel", () => {
		mkdirSync(join(folder, ".github"), { recursive: true });
		writeFileSync(
			join(folder, ".github/android-certificate.sha256"),
			check(original, "", "print").output,
		);
		expect(check(original, "stable").code).toBe(0);
		const other = keystore("other");
		for (const channel of ["nightly", "stable"]) expect(check(other, channel).code).toBe(1);
	});
});
