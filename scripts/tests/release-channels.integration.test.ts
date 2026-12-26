import { afterAll, describe, expect, test } from "bun:test";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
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
		const revision = run(["git", "rev-list", "--count", "HEAD"], root).output.trim();
		const nightly = plan("nightly", 14);
		expect(nightly.version).toBe(`0.0.0-nightly.${revision}`);
		expect(nightly.tag).toBe(`r${revision}`);
		expect(JSON.parse(nightly.matrix)).not.toHaveLength(0);
		expect(Bun.semver.order(nightly.version, "0.0.0-nightly.1")).toBe(1);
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
			GITHUB_OUTPUT: join(folder, "output"),
			GITHUB_REPOSITORY: "example/app",
			GITHUB_SHA: "abc",
			MATRIX: JSON.stringify([
				{ platform: "linux", variant },
				{ platform: "android", variant },
			]),
			RELEASE_TAG: "v1.2.3",
		});
		expect(result.output).toBe("");
		const manifest = JSON.parse(readFileSync(join(folder, "release-assets/updater.json"), "utf8"));
		const url = "https://github.com/example/app/releases/download/v1.2.3";
		expect(manifest.version).toBe("1.2.3");
		expect(manifest.platforms).toEqual({
			"android-aarch64": { sha256: "aa", signature: "", url: `${url}/arm64.apk`, versionCode: 7 },
			"linux-x86_64": { signature: "sig", url: `${url}/app.AppImage` },
		});
	});
});

describe("platforms that failed to build", () => {
	const variant = { slug: "", suffix: "" };
	const previousAndroid = {
		buildNumber: 5,
		certificateSHA256: "cert",
		platform: "android",
		variant: "",
	};

	/** Gathers a run that planned Linux, Android and iOS; `gh` serves `previous` as the current nightly's builds. */
	function gather(channel: "nightly" | "stable", built: string[], previous?: object[]) {
		const folder = sandbox();
		for (const platform of built) {
			const base = join(folder, "downloaded", `app-${platform}`);
			mkdirSync(join(base, "release"), { recursive: true });
			writeFileSync(join(base, "release", `${platform}.bin`), platform);
			writeFileSync(
				join(base, "metadata.json"),
				JSON.stringify({
					buildNumber: 7,
					commit: "abc",
					platform,
					signed: true,
					variant: "",
					version: "1.2.3",
				}),
			);
		}
		const release = previous
			? `*"/releases?per_page=100") echo '[{"tag_name":"r42","draft":false,"prerelease":true,"assets":[{"id":1,"name":"builds.json"}]}]'; exit 0 ;;
*"/releases/assets/1") echo '${JSON.stringify(previous)}'; exit 0 ;;`
			: `*"/releases?per_page=100") echo '[]'; exit 0 ;;`;
		writeFileSync(
			join(folder, "gh"),
			`#!/bin/sh\ncase "$*" in\n${release}\n*) echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;\nesac\n`,
			{ mode: 0o755 },
		);
		const result = run(["python3", script("prepare-release.py")], folder, {
			BUILD_NUMBER: "7",
			CHANNEL: channel,
			EXPECTED_VERSION: "1.2.3",
			GITHUB_OUTPUT: join(folder, "output"),
			GITHUB_REPOSITORY: "example/app",
			GITHUB_SHA: "abc",
			MATRIX: JSON.stringify(["linux", "android", "ios"].map(platform => ({ platform, variant }))),
			PATH: `${folder}:${process.env.PATH}`,
			RELEASE_TAG: "r43",
		});
		const read = (file: string) => (result.code === 0 ? readFileSync(join(folder, file), "utf8") : "");
		return {
			...result,
			builds: JSON.parse(read("release-assets/builds.json") || "[]"),
			outputs: read("output").trim().split("\n"),
		};
	}

	test("a nightly is published without them and names them", () => {
		const { builds, code, outputs } = gather("nightly", ["linux", "android"]);
		expect(code).toBe(0);
		expect(builds.map((build: { platform: string }) => build.platform)).toEqual(["linux", "android"]);
		expect(outputs).toEqual([
			`android=${JSON.stringify([{ platform: "android", variant }])}`,
			"missing=ios",
		]);
	});

	test("a nightly without Android skips Google Play and keeps the recorded certificate", () => {
		const { builds, outputs } = gather("nightly", ["linux"], [previousAndroid]);
		expect(outputs).toEqual(["android=[]", "missing=android, ios"]);
		expect(builds).toContainEqual(previousAndroid);
	});

	test("a new Android build replaces the recorded one", () => {
		const { builds } = gather("nightly", ["linux", "android", "ios"], [previousAndroid]);
		expect(builds).toHaveLength(3);
		expect(builds).not.toContainEqual(previousAndroid);
	});

	test("a stable release needs every platform, and a nightly at least one", () => {
		expect(gather("stable", ["linux", "android"]).code).toBe(1);
		expect(gather("stable", ["linux", "android", "ios"]).code).toBe(0);
		expect(gather("nightly", []).code).toBe(1);
	});

	test("re-running a run never replaces a newer nightly, but may complete its own", () => {
		const nightly = (buildNumber: number) => [{ ...previousAndroid, buildNumber }];
		expect(gather("nightly", ["linux"], nightly(8)).code).toBe(1);
		expect(gather("nightly", ["linux"], nightly(7)).code).toBe(0);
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
	const read = (store: string, command: string, env: Record<string, string> = {}) =>
		run(["python3", script("android-certificate.py"), command], folder, {
			ANDROID_KEY_ALIAS: "Release",
			ANDROID_KEYSTORE_BASE64: store,
			ANDROID_KEYSTORE_PASSWORD: "secret",
			GITHUB_REPOSITORY: "example/app",
			...env,
		});
	const other = keystore("other");
	const fingerprints = {
		original: read(original, "print").output.trim(),
		other: read(other, "print").output.trim(),
	};

	/** Checks a keystore against published releases served by a stand-in for `gh`; an unlisted release answers 404. */
	function check(store: string, releases: Partial<Record<"nightly" | "stable", object[]>>, failure = "") {
		const bin = sandbox();
		const respond = (path: string, body: object) =>
			`*"/releases/${path}") echo '${JSON.stringify(body)}'; exit 0 ;;`;
		const release = (path: string, id: number, builds?: object[]) =>
			builds
				? [respond(path, { assets: [{ id, name: "builds.json" }] }), respond(`assets/${id}`, builds)]
				: [];
		const cases = [
			...release("latest", 1, releases.stable),
			...(releases.nightly
				? [
						`*"/releases?per_page=100") echo '${JSON.stringify([{ assets: [{ id: 2, name: "builds.json" }], draft: false, prerelease: true, tag_name: "r42" }])}'; exit 0 ;;`,
						respond("assets/2", releases.nightly),
					]
				: failure
					? []
					: [`*"/releases?per_page=100") echo '[]'; exit 0 ;;`]),
		];
		writeFileSync(
			join(bin, "gh"),
			`#!/bin/sh\ncase "$*" in\n${cases.join("\n")}\n*) echo "gh: ${failure || "Not Found (HTTP 404)"}" >&2; exit 1 ;;\nesac\n`,
			{ mode: 0o755 },
		);
		return read(store, "check", { PATH: `${bin}:${process.env.PATH}` });
	}
	const signed = (certificateSHA256: string) => [
		{ platform: "linux" },
		{ certificateSHA256, platform: "android" },
	];

	test("the first release has nothing to compare, nor do releases without a recorded certificate", () => {
		expect(check(original, {}).code).toBe(0);
		expect(check(original, { stable: [{ platform: "android" }] }).code).toBe(0);
	});

	test("a key that differs from either published channel stops the run", () => {
		const { original: same, other: different } = fingerprints;
		expect(same).not.toBe(different);
		expect(check(original, { nightly: signed(same), stable: signed(same) }).code).toBe(0);
		expect(check(original, { nightly: signed(same), stable: signed(different) }).code).toBe(1);
		expect(check(original, { nightly: signed(different), stable: signed(same) }).code).toBe(1);
		// Replaced in both channels at once: still not the key of the installed apps.
		expect(check(other, { nightly: signed(same), stable: signed(same) }).code).toBe(1);
	});

	test("an unreadable release is an error, never a pass", () => {
		expect(check(original, {}, "Bad gateway (HTTP 502)").code).toBe(1);
	});
});

describe("Linux packages", () => {
	/** Builds with a stand-in for the Tauri CLI that names packages and rejects RPM versions like the real bundler. */
	function buildLinux(version: string, extraEnv: Record<string, string> = {}) {
		const folder = sandbox();
		const bin = sandbox();
		const native = join(folder, "frontend/src-tauri");
		mkdirSync(native, { recursive: true });
		writeFileSync(
			join(native, "tauri.conf.json"),
			JSON.stringify({ identifier: "com.example.app", version: "1.0.0" }),
		);
		if (extraEnv.TAURI_UPDATER_PUBKEY) {
			run(["git", "init", "-q"], folder);
			run(
				[
					"git",
					"-c",
					"user.name=test",
					"-c",
					"user.email=test@example.com",
					"commit",
					"--allow-empty",
					"-q",
					"-m",
					"init",
				],
				folder,
			);
		}
		writeFileSync(
			join(bin, "bun"),
			`#!${process.execPath}
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(4);
let version, release = "1";
args.forEach((arg, index) => {
	if (args[index - 1] !== "--config") return;
	const config = JSON.parse(existsSync(arg) ? readFileSync(arg, "utf8") : arg);
	version = config.version ?? version;
	release = config.bundle?.linux?.rpm?.release ?? release;
});
const names = {
	appimage: \`App_\${version}_amd64.AppImage\`,
	deb: \`App_\${version}_amd64.deb\`,
	rpm: \`App-\${version}-\${release}.x86_64.rpm\`,
};
for (const bundle of args[args.indexOf("--bundles") + 1].split(",")) {
	if (bundle === "rpm" && /-/.test(version + release)) throw new Error("invalid version " + version);
	mkdirSync("src-tauri/target/release/bundle/" + bundle, { recursive: true });
	writeFileSync("src-tauri/target/release/bundle/" + bundle + "/" + names[bundle], version + " " + release);
	if (bundle === "appimage" && process.env.TAURI_SIGNING_PRIVATE_KEY) {
		writeFileSync("src-tauri/target/release/bundle/" + bundle + "/" + names[bundle] + ".sig", "signed-payload\\n");
	}
}
`,
			{ mode: 0o755 },
		);
		const result = run(["python3", script("build-native.py")], folder, {
			BASE_VERSION: "1.0.0",
			BUILD_NUMBER: "7",
			EXPECTED_VERSION: version,
			GITHUB_REPOSITORY: "example/app",
			GITHUB_SHA: "abc",
			GITHUB_STEP_SUMMARY: join(folder, "summary"),
			PATH: `${bin}:${process.env.PATH}`,
			PLATFORM: "linux",
			RUNNER_TEMP: bin,
			...extraEnv,
		});
		if (result.code !== 0) throw new Error(result.output);
		const release = join(folder, "native-artifacts/release");
		const files = readdirSync(release);
		const rpm = files.find(name => name.endsWith(".rpm")) ?? "";
		const updaterPath = join(folder, "native-artifacts/updater.json");
		return {
			files,
			metadata: readFileSync(join(release, rpm), "utf8"),
			name: rpm,
			updater: existsSync(updaterPath) ? JSON.parse(readFileSync(updaterPath, "utf8")) : null,
		};
	}

	test("a nightly RPM moves its prerelease out of the version, which RPM requires", () => {
		const { metadata, name } = buildLinux("0.0.0-nightly.16");
		expect(metadata).toBe("0.0.0 0.nightly.16");
		expect(name).toBe("App-0.0.0-nightly.16-1.x86_64.rpm");
	});

	test("a stable RPM keeps its version and the first release number", () => {
		const { metadata, name } = buildLinux("1.0.0");
		expect(metadata).toBe("1.0.0 1");
		expect(name).toBe("App-1.0.0-1.x86_64.rpm");
	});

	test("embeds updater signatures in updater.json without publishing .sig release assets", () => {
		const { files, updater } = buildLinux("1.0.0", {
			TAURI_SIGNING_PRIVATE_KEY: "dummy-key",
			TAURI_UPDATER_PUBKEY: "dummy-pubkey",
		});
		expect(files.some(name => name.endsWith(".sig"))).toBe(false);
		expect(updater).toEqual({
			platforms: {
				"linux-x86_64": {
					asset: "App_1.0.0_amd64.AppImage",
					signature: "signed-payload",
				},
			},
			version: "1.0.0",
		});
	});
});
