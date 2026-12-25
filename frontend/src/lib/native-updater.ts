import { invoke, isTauri } from "@tauri-apps/api/core";

export interface PendingUpdate {
	install: () => Promise<void>;
	version: string;
}

const isIos = () => /iphone|ipad/i.test(navigator.userAgent);

export const isAndroid = () => /android/i.test(navigator.userAgent);

/** In-app updates exist in the Tauri desktop and Android shells (never iOS, never the browser). */
export const canUpdateNatively = () => isTauri() && !isIos();

/**
 * Site files update by themselves through the `site-update` plugin: a newer site with the same native code is
 * downloaded in the background and used from the next launch. A full update is only needed when the newest build
 * has other native code, or when site updates do not exist (local builds, a channel that never published one).
 */
async function needsFullUpdate() {
	const status = await invoke<"current" | "disabled" | "native" | "site" | "unavailable">(
		"plugin:site-update|check",
	);
	return status !== "current" && status !== "site";
}

/** Tells the shell that the interface started. A site that never does is dropped after two launches. */
export async function confirmSiteStarted(): Promise<void> {
	if (isTauri()) await invoke("plugin:site-update|confirm");
}

/**
 * APKs follow their channel's newest build through the `android-update` plugin. It reports nothing in local
 * builds and in Google Play installs, which Play updates.
 */
async function checkAndroidUpdate(): Promise<PendingUpdate | null> {
	const { silent, version } = await invoke<{ silent?: boolean; version?: string }>(
		"plugin:android-update|check",
	);
	if (!version) return null;

	// Android 12+ with installs allowed: installed by itself once the app has been in the background for a while.
	if (silent) {
		try {
			await invoke("plugin:android-update|install", { silent: true });
			return null;
		} catch {
			// Offered below instead.
		}
	}
	// Downloads and verifies the APK, then hands it to the system installer, which asks the user.
	return { install: () => invoke("plugin:android-update|install", { silent: false }), version };
}

/**
 * Looks for a newer build. Returns the full update the user can install, or null when there is none or when only
 * the site files changed. Rejects when the build has no updater config.
 */
export async function checkNativeUpdate(): Promise<PendingUpdate | null> {
	if (!(await needsFullUpdate()) || !canUpdateNatively()) return null;
	if (isAndroid()) return checkAndroidUpdate();

	const { check } = await import("@tauri-apps/plugin-updater");
	const update = await check();
	if (!update) return null;

	return {
		install: async () => {
			await update.downloadAndInstall();
			const { relaunch } = await import("@tauri-apps/plugin-process");
			await relaunch();
		},
		version: update.version,
	};
}

const LAUNCH_CHECK_TIMEOUT_MS = 5000;

/**
 * Runs before the UI mounts: installs a pending full release and relaunches without asking, so the user never
 * sees an outdated build. Any failure (offline, no updater config, bad download) resolves quietly and the
 * app starts normally; the banner remains the fallback for later checks. Desktop only: Android installs while
 * the app is in the background, or offers the update in the banner.
 */
export async function installUpdateBeforeLaunch(root: HTMLElement): Promise<void> {
	if (!canUpdateNatively() || isAndroid()) return;

	try {
		const full = await Promise.race([
			needsFullUpdate(),
			new Promise<false>(resolve => setTimeout(resolve, LAUNCH_CHECK_TIMEOUT_MS, false)),
		]);
		if (!full) return;

		const { check } = await import("@tauri-apps/plugin-updater");
		const update = await check({ timeout: LAUNCH_CHECK_TIMEOUT_MS });
		if (!update) return;

		root.textContent = `Atualizando para a versão ${update.version}...`;
		root.style.cssText =
			"display:grid;min-height:100vh;place-items:center;font-family:system-ui,sans-serif";
		await update.downloadAndInstall();
		const { relaunch } = await import("@tauri-apps/plugin-process");
		await relaunch();
		// Windows exits inside the installer; keep the splash until the process goes away.
		await new Promise(() => {});
	} catch {
		root.textContent = "";
		root.removeAttribute("style");
	}
}
