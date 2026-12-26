import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

let tauri = false;
mock.module("@tauri-apps/api/core", () => ({ isTauri: () => tauri }));

const { captureTauriAuthToken, getTauriAuthToken, setTauriAuthToken } = await import("./tauri-auth-token");

const store = new Map<string, string>();
const originalStorage = globalThis.localStorage;

describe("tauri-auth-token", () => {
	beforeEach(() => {
		tauri = false;
		store.clear();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: {
				clear: () => store.clear(),
				getItem: (key: string) => store.get(key) ?? null,
				get length() {
					return store.size;
				},
				removeItem: (key: string) => store.delete(key),
				setItem: (key: string, value: string) => store.set(key, value),
			},
		});
	});

	afterEach(() => {
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: originalStorage,
		});
	});

	test("stays inactive outside Tauri so web uses HttpOnly cookies only", () => {
		setTauriAuthToken("tok_web");
		captureTauriAuthToken(new Headers({ "set-auth-token": "tok_header" }));
		expect(getTauriAuthToken()).toBeNull();
		expect(store.size).toBe(0);
	});

	test("captures, reads, and clears the bearer token inside Tauri", () => {
		tauri = true;
		captureTauriAuthToken(new Headers({ "set-auth-token": "tok_native" }));
		expect(getTauriAuthToken()).toBe("tok_native");

		setTauriAuthToken(null);
		expect(getTauriAuthToken()).toBeNull();
	});
});
