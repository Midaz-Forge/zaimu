import { isTauri } from "@tauri-apps/api/core";

const STORAGE_KEY = "zaimu.tauri.auth-token";

/**
 * Bearer token storage used only inside Tauri native shells.
 * Web stays strictly on HttpOnly cookies; native WebViews (Android, WebKitGTK, WKWebView)
 * block cross-site third-party cookies by default.
 */
export function getTauriAuthToken(): string | null {
	if (!isTauri()) return null;
	try {
		return localStorage.getItem(STORAGE_KEY) || null;
	} catch {
		return null;
	}
}

export function setTauriAuthToken(token: string | null): void {
	if (!isTauri()) return;
	try {
		if (token) localStorage.setItem(STORAGE_KEY, token);
		else localStorage.removeItem(STORAGE_KEY);
	} catch {
		// Storage unavailable in restricted webview contexts.
	}
}

export function captureTauriAuthToken(headers: Headers): void {
	if (!isTauri()) return;
	const token = headers.get("set-auth-token");
	if (token) setTauriAuthToken(token);
}
