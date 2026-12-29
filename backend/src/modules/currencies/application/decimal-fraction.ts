/** Exact positive ratio of a decimal text, including the exponent form of JSON numbers. */
export function fraction(value: string): { units: bigint; scale: bigint } {
	const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(value);
	if (!match) throw new RangeError("Taxa decimal inválida");
	const decimal = match[2] ?? "";
	const exponent = Number(match[3] ?? 0);
	if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1000)
		throw new RangeError("Taxa fora da precisão suportada");
	let units = BigInt(match[1] + decimal);
	const digits = decimal.length - exponent;
	if (digits < 0) units *= 10n ** BigInt(-digits);
	if (units <= 0n) throw new RangeError("Taxa deve ser positiva");
	return { scale: 10n ** BigInt(Math.max(0, digits)), units };
}
