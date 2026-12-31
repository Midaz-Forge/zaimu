import { describe, expect, test } from "bun:test";
import { connectionStatusTone } from "./connection-status";

describe("connection status tone", () => {
	test("maps authorization states to chip tones", () => {
		expect(connectionStatusTone("AUTHORISED")).toBe("positive");
		expect(connectionStatusTone("AWAITING_AUTHORIZATION")).toBe("warning");
		expect(connectionStatusTone("ERROR")).toBe("danger");
	});
});
