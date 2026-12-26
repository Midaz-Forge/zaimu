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
