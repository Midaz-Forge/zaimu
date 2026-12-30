import { expect, test } from "bun:test";
import { requireCi } from "./ci-only";

test("refuses service suites locally and allows them in CI", () => {
	expect(() => requireCi("Integration tests", {})).toThrow("only run in CI");
	expect(() => requireCi("Integration tests", { CI: "1" })).not.toThrow();
});
