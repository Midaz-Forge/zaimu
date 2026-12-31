import { describe, expect, test } from "bun:test";
import { inferHolder } from "./infer-holder";

const movement = (amount: number, minute: number, partyTaxId: string | null = null) => ({
	amount,
	at: minute * 60_000,
	partyTaxId,
});
const holder = "52998224725";

describe("inferHolder", () => {
	test("the document other accounts name in mirrored movements is the holder", () => {
		expect(
			inferHolder(
				[movement(10, 0), movement(20, 100), movement(30, 200)],
				[
					movement(-10, 0, holder),
					movement(-20, 101, "529.982.247-25"),
					movement(-99, 200, "11144477735"),
				],
			),
		).toEqual({ counted: 2, taxId: holder });
	});
	test("disagreement, a single movement or a distant one proves nothing", () => {
		expect(
			inferHolder(
				[movement(10, 0), movement(20, 100)],
				[movement(-10, 0, holder), movement(-20, 100, "11144477735")],
			),
		).toBeNull();
		expect(inferHolder([movement(10, 0)], [movement(-10, 0, holder)])).toBeNull();
		expect(
			inferHolder(
				[movement(10, 0), movement(20, 100)],
				[movement(-10, 5, holder), movement(-20, 105, holder)],
			),
		).toBeNull();
	});
	test("a movement with two possible mirrors is ignored", () => {
		expect(
			inferHolder(
				[movement(10, 0), movement(20, 100)],
				[movement(-10, 0, holder), movement(-10, 1, holder), movement(-20, 100, holder)],
			),
		).toBeNull();
	});
});
