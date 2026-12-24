/** Order of every option list: special actions first, then regular options by label. */
export function sortOptions<T extends { label: string; special?: boolean }>(
	options: T[],
	alphabetical = true,
) {
	return options.toSorted((left, right) => {
		if (left.special || right.special)
			return Number(Boolean(right.special)) - Number(Boolean(left.special));
		return alphabetical ? left.label.localeCompare(right.label, "pt-BR", { sensitivity: "base" }) : 0;
	});
}
