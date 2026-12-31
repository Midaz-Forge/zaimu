import { describe, expect, it } from "bun:test";
import { routeLoadingLabel } from "./route-loading-label";

describe("routeLoadingLabel", () => {
	it("names the section being opened", () => {
		expect(routeLoadingLabel("/")).toBe("Carregando visão geral");
		expect(routeLoadingLabel("/transactions")).toBe("Carregando transações");
		expect(routeLoadingLabel("/credit-cards/abc")).toBe("Carregando cartões");
	});

	it("falls back to a generic caption", () => {
		expect(routeLoadingLabel("/admin/taxes")).toBe("Carregando");
		expect(routeLoadingLabel("/account")).toBe("Carregando");
		expect(routeLoadingLabel("/transactionsx")).toBe("Carregando");
	});
});
