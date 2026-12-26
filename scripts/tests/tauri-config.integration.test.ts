import { expect, test } from "bun:test";

// An older tauri-build rejects the field and fails every platform.
test("the Tauri crates know androidTauriProtocolHostname", async () => {
	const tauri = `${import.meta.dir}/../../frontend/src-tauri`;
	const config = (await Bun.file(`${tauri}/tauri.conf.json`).json()) as { app: Record<string, unknown> };
	expect(config.app).toHaveProperty("androidTauriProtocolHostname");
	const manifest = await Bun.file(`${tauri}/Cargo.toml`).text();
	const minimum = (name: string) =>
		manifest.match(new RegExp(`^${name} = \\{ version = "([^"]+)"`, "m"))![1]!;
	expect(Bun.semver.order(`${minimum("tauri")}.0`, "2.13.0")).toBeGreaterThanOrEqual(0);
	expect(Bun.semver.order(`${minimum("tauri-build")}.0`, "2.8.0")).toBeGreaterThanOrEqual(0);
});

// Otherwise `cargo update` with a newer local compiler locks crates that fail every platform in CI.
test("the crate declares the Rust version that CI builds with", async () => {
	const [manifest, workflow] = await Promise.all([
		Bun.file(`${import.meta.dir}/../../frontend/src-tauri/Cargo.toml`).text(),
		Bun.file(`${import.meta.dir}/../../.github/workflows/apps.yml`).text(),
	]);
	const declared = manifest.match(/^rust-version = "([^"]+)"/m)?.[1];
	expect(declared).toBeDefined();
	expect(workflow).toContain(`RUST_TOOLCHAIN: "${declared}.0"`);
	expect(manifest).toMatch(/^resolver = "3"/m);
});
