import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { ChartStepper, parsePeriodCount } from "./ChartStepper";

test("period count input renders beside the step buttons and keeps large values", () => {
	const html = renderToStaticMarkup(
		<TooltipProvider>
			<ChartStepper label="Posteriores" min={0} onChange={() => undefined} value={40} />
		</TooltipProvider>,
	);
	expect(html).toContain('aria-label="Posteriores: quantidade de períodos"');
	expect(html).toContain('inputMode="numeric"');
	expect(html).toContain('type="text"');
	expect(html).toContain('placeholder="0"');
	expect(html).toContain('value="40"');
});

test("typed period counts clamp to the allowed range and ignore invalid text", () => {
	expect(parsePeriodCount("120", 0)).toBe(120);
	expect(parsePeriodCount("9", 0, 6)).toBe(6);
	expect(parsePeriodCount("0", 1)).toBe(1);
	expect(parsePeriodCount("", 0)).toBeNull();
	expect(parsePeriodCount("-2", 0)).toBeNull();
	expect(parsePeriodCount("abc", 0)).toBeNull();
});
