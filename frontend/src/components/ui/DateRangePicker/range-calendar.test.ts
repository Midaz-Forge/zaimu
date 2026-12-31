import { describe, expect, test } from "bun:test";
import { dayKey, makeDate, pickBoundary, pickDate, presetRanges, summarizeRange } from "./range-calendar";

describe("pickDate", () => {
	test("starts then ends a range", () => {
		const first = pickDate({ end: null, start: null }, makeDate(2026, 11, 10));
		expect(first.end).toBeNull();
		const second = pickDate(first, makeDate(2026, 11, 20));
		expect(dayKey(second.start!)).toBe(dayKey(makeDate(2026, 11, 10)));
		expect(dayKey(second.end!)).toBe(dayKey(makeDate(2026, 11, 20)));
	});

	test("swaps when the second date is earlier and restarts after a full range", () => {
		const swapped = pickDate({ end: null, start: makeDate(2026, 11, 20) }, makeDate(2026, 11, 5));
		expect(dayKey(swapped.start!)).toBe(dayKey(makeDate(2026, 11, 5)));
		expect(dayKey(swapped.end!)).toBe(dayKey(makeDate(2026, 11, 20)));
		expect(pickDate(swapped, makeDate(2026, 11, 1)).end).toBeNull();
	});
});

describe("pickBoundary", () => {
	const early = makeDate(2026, 11, 5);
	const late = makeDate(2026, 11, 20);

	test("changes the start of an open-ended period without ending it", () => {
		expect(pickBoundary({ end: null, start: late }, "start", early)).toEqual({ end: null, start: early });
		expect(pickBoundary({ end: null, start: early }, "start", late)).toEqual({ end: null, start: late });
	});

	test("sets an end without a start", () => {
		expect(pickBoundary({ end: null, start: null }, "end", late)).toEqual({ end: late, start: null });
	});

	test("never leaves the start after the end", () => {
		expect(pickBoundary({ end: early, start: null }, "start", late)).toEqual({ end: null, start: late });
		expect(pickBoundary({ end: null, start: late }, "end", early)).toEqual({ end: late, start: early });
	});
});

describe("summarizeRange", () => {
	test("accepts a single side when bounds may be open", () => {
		const date = makeDate(2026, 11, 5);
		expect(summarizeRange({ end: date, start: null }, true)).toMatchObject({
			complete: true,
			hint: "Sem início",
			label: "Até 5 dez 2026",
		});
		expect(summarizeRange({ end: null, start: date }, true).label).toBe("A partir de 5 dez 2026");
		expect(summarizeRange({ end: null, start: null }, true).complete).toBe(false);
		expect(summarizeRange({ end: date, start: null }).complete).toBe(false);
	});

	test("describes empty, partial and complete ranges", () => {
		expect(summarizeRange({ end: null, start: null }).label).toBe("Nenhum período");
		expect(summarizeRange({ end: null, start: makeDate(2026, 11, 5) }).hint).toBe(
			"Selecione a data final",
		);
		const full = summarizeRange({ end: makeDate(2026, 11, 7), start: makeDate(2026, 11, 1) });
		expect(full.label).toBe("1 dez – 7 dez 2026");
		expect(full.hint).toBe("7 dias");
	});
});

describe("presetRanges", () => {
	test("covers the month presets", () => {
		const presets = presetRanges(makeDate(2026, 11, 6));
		const month = presets.find(preset => preset.label === "Este mês")!;
		expect(dayKey(month.end)).toBe(dayKey(makeDate(2026, 11, 31)));
		const last = presets.find(preset => preset.label === "Mês passado")!;
		expect(dayKey(last.start)).toBe(dayKey(makeDate(2026, 10, 1)));
	});
});
