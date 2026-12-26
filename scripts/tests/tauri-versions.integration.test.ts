import { expect, test } from "bun:test";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");

const minor = (version: string | undefined) => version?.split(".").slice(0, 2).join(".");

// The CLI validates `tauri.conf.json` with its own schema, then `tauri-build` parses it again with the locked
// `tauri-utils`: a CLI newer than the crates accepts fields that fail every native build.
test("the locked Tauri crate, CLI and JavaScript API share one minor version", async () => {
	const [cargoLock, bunLock] = await Promise.all([
		Bun.file(resolve(root, "frontend/src-tauri/Cargo.lock")).text(),
		Bun.file(resolve(root, "bun.lock")).text(),
	]);
	const crate = minor(/^name = "tauri"\nversion = "([^"]+)"/m.exec(cargoLock)?.[1]);
	const npm = (name: string) =>
		minor(new RegExp(`^\\s*"${name}": \\["${name}@([^"]+)"`, "m").exec(bunLock)?.[1]);

	expect(crate).toBeDefined();
	expect({ api: npm("@tauri-apps/api"), cli: npm("@tauri-apps/cli") }).toEqual({ api: crate, cli: crate });
});
