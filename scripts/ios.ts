#!/usr/bin/env bun
/**
 * iOS toolchain on Linux (xtool in Docker). See docs/development/ios.md.
 *
 *   bun ios setup                 build the toolchain image
 *   bun ios auth                  log in to Apple (App Store Connect API key or Apple ID)
 *   bun ios sdk <Xcode.xip>       install the Apple SDK from a downloaded Xcode.xip
 *   bun ios doctor                report what is installed
 *   bun ios xtool <args...>       run any other xtool command
 *
 * Credentials and the SDK stay in the local Docker volume, never in the image or the repository.
 */
import { dirname, resolve } from "node:path";

const IMAGE = "zaimu-ios-toolchain";
const VOLUME = "zaimu-ios-state";
const root = resolve(import.meta.dir, "..");

async function docker(args: string[]) {
	const process = Bun.spawn(["docker", ...args], {
		stderr: "inherit",
		stdin: "inherit",
		stdout: "inherit",
	});
	const code = await process.exited;
	if (code !== 0) globalThis.process.exit(code);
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
	case "xtool":
		await container(["xtool", ...args]);
		break;
	default:
		console.error("Usage: bun ios <setup|auth|sdk|doctor|xtool> (see the header of scripts/ios.ts)");
		process.exit(1);
}
