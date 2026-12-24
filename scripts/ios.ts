#!/usr/bin/env bun
/**
 * iOS toolchain on Linux (xtool in Docker). See docs/development/ios.md.
 *
 *   bun ios setup                 build the toolchain image
 *   bun ios auth                  log in to Apple (App Store Connect API key or Apple ID)
 *   bun ios sdk <Xcode.xip>       install the Apple SDK from a downloaded Xcode.xip
 *   bun ios doctor                report what is installed
 *   bun ios build                 unsigned IPA against staging, for sideloading
 *   bun ios package               generate the SwiftPM package only (no SDK needed, for validation)
 *   bun ios xtool <args...>       run any other xtool command
 *
 * The image, the SDK and the credentials are machine-wide (shared by every project that uses this script); they
 * stay in the local Docker volume, never in the image or the repository.
 */
import { basename, dirname, resolve } from "node:path";
import { parseEnv } from "node:util";

const VOLUME = "xtool-state";
const root = resolve(import.meta.dir, "..");
// Tagged by content, so projects on different toolchain versions do not overwrite each other's image.
const IMAGE = `xtool-toolchain:${Bun.hash(await Bun.file(resolve(root, "scripts/ios/Dockerfile")).text()).toString(16)}`;

async function docker(args: string[]) {
	const process = Bun.spawn(["docker", ...args], {
		stderr: "inherit",
		stdin: "inherit",
		stdout: "inherit",
	});
	const code = await process.exited;
	if (code !== 0) globalThis.process.exit(code);
}

// The web bundle is embedded by the Rust build, so it is built first, on the host, with the staging variables.
async function buildFrontend() {
	const staging = parseEnv(await Bun.file(resolve(root, ".github/vars/staging.env")).text());
	const variables = Object.fromEntries(
		Object.entries(staging).filter(([name]) => name.startsWith("VITE_")),
	);
	const build = Bun.spawn(["bunx", "turbo", "-F", "frontend", "build"], {
		cwd: root,
		env: { ...process.env, ...variables },
		stderr: "inherit",
		stdout: "inherit",
	});
	if ((await build.exited) !== 0) process.exit(1);
}

function container(command: string[], mounts: string[] = []) {
	const tty = process.stdin.isTTY ? ["-it"] : ["-i"];
	return docker([
		"run",
		"--rm",
		...tty,
		"-v",
		`${VOLUME}:/state`,
		"-v",
		`${root}:/work`,
		"-e",
		`PROJECT=${basename(root)}`,
		...mounts.flatMap(mount => ["-v", mount]),
		IMAGE,
		...command,
	]);
}

const [command, ...args] = process.argv.slice(2);

switch (command) {
	case "setup":
		await docker(["build", "-t", IMAGE, resolve(root, "scripts/ios")]);
		break;
	case "auth":
		await container(["xtool", "auth", "login", ...args]);
		break;
	case "sdk": {
		const xip = args[0] && resolve(args[0]);
		if (!xip || !(await Bun.file(xip).exists()))
			throw new Error("Usage: bun ios sdk <path to Xcode.xip>");
		await container(
			["xtool", "xcode", "install", `/xip/${xip.slice(dirname(xip).length + 1)}`],
			[`${dirname(xip)}:/xip:ro`],
		);
		break;
	}
	case "doctor":
		await container([
			"sh",
			"-c",
			"swift --version; rustc --version; xtool --version; xtool auth status; xtool xcode status",
		]);
		break;
	case "build":
		await buildFrontend();
		await container(["bash", "/work/scripts/ios/build.sh", "build"]);
		break;
	case "package":
		await container(["bash", "/work/scripts/ios/build.sh", "package"]);
		break;
	case "xtool":
		await container(["xtool", ...args]);
		break;
	default:
		console.error(
			"Usage: bun ios <setup|auth|sdk|doctor|build|package|xtool> (see the header of scripts/ios.ts)",
		);
		process.exit(1);
}
