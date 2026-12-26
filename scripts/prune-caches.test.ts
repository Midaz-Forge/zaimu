import { expect, test } from "bun:test";
import { type Cache, familyOf, superseded } from "./prune-caches";

const main = "refs/heads/main";
let id = 0;
const cache = (key: string, day: number, ref = main, version = "paths"): Cache => ({
	created_at: `2026-12-${String(day).padStart(2, "0")}T00:00:00Z`,
	id: ++id,
	key,
	ref,
	size_in_bytes: 1,
	version,
});

test("a family is the key without its versions and hashes", () => {
	const hash = "766ada9e6c440c5fa08ac1c6526a2dd3f45a9aa9b42b27f02a4eade44f12c9a8";
	expect(
		[
			`Linux-bun-${hash}`,
			"bun-bt+R5Jfb45wKToWjz8t3UoJqeBk=",
			"v0-rust-windows-platforms-Linux-x64-e75958d1-6dd08ce0",
			"v1-rust-windows-platforms-Linux-x64-aaaaaaaa-6dd08ce0",
			"xwin-Linux-0.23.1",
			"docker-images-postgres16-valkey-rabbitmq-v1",
			`gradle--${hash}`,
			`gradle-brand-${hash}`,
			"docker.io--tonistiigi--binfmt-latest-linux-x64",
		].map(familyOf),
	).toEqual([
		"Linux-bun",
		"bun",
		"rust-windows-platforms-Linux-x64",
		"rust-windows-platforms-Linux-x64",
		"xwin-Linux",
		"docker-images-postgres16-valkey-rabbitmq",
		"gradle-",
		"gradle-brand",
		"docker.io--tonistiigi--binfmt-latest-linux-x64",
	]);
});

test("only the newest cache of each family survives, per platform and paths", () => {
	const old = cache("v0-rust-linux-platforms-Linux-x64-e75958d1-6dd08ce0", 1);
	const caches = [
		old,
		cache("v1-rust-linux-platforms-Linux-x64-e75958d1-6dd08ce0", 2),
		cache("v0-rust-android-platforms-Linux-x64-e75958d1-6dd08ce0", 1),
		cache("bun-bt+R5Jfb45wKToWjz8t3UoJqeBk=", 1),
		cache("bun-vyrKTwhw5PEh6pGRz1Zgyle11uQ=", 2, main, "macOS paths"),
	];
	expect(superseded(caches, new Set([main]))).toEqual([old]);
});

test("each live ref keeps its own caches and dead refs keep none", () => {
	const open = cache("Linux-bun-aaaaaaaa", 1, "refs/pull/2/merge");
	const closed = cache("Linux-bun-bbbbbbbb", 3, "refs/pull/1/merge");
	const current = cache("Linux-bun-cccccccc", 2);
	expect(superseded([open, closed, current], new Set([main, "refs/pull/2/merge"]))).toEqual([closed]);
});
