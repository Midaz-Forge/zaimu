const SCALE = 18;

/** Units at the ledger's 18-place scale. Digits past it are dropped: the ledger cannot store them. */
export function toUnits(amount: string): bigint {
	const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount);
	if (!match) throw new RangeError("Valor decimal inválido");
	const units = BigInt(match[2] + (match[3] ?? "").slice(0, SCALE).padEnd(SCALE, "0"));
	return match[1] ? -units : units;
}

export function fromUnits(units: bigint): string {
	const text = (units < 0n ? -units : units).toString().padStart(SCALE + 1, "0");
	const fraction = text.slice(-SCALE).replace(/0+$/, "");
	return `${units < 0n ? "-" : ""}${text.slice(0, -SCALE)}${fraction ? `.${fraction}` : ""}`;
}

/** Truncates to an asset's precision: the same token may declare more places on one network than on another. */
export function truncateTo(units: bigint, decimals: number): bigint {
	const step = 10n ** BigInt(SCALE - Math.min(Math.max(decimals, 0), SCALE));
	return (units / step) * step;
}
