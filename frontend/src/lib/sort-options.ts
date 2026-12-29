/** Order of every option list: special actions first, then regular options by group (as first supplied) and label. */
export function sortOptions<T extends { group?: string; label: string; special?: boolean }>(
	options: T[],
	alphabetical = true,
) {
	const groups = new Map<string | undefined, number>();
	for (const option of options)
		if (!option.special && !groups.has(option.group)) groups.set(option.group, groups.size);
	return options.toSorted((left, right) => {
		if (left.special || right.special)
			return Number(Boolean(right.special)) - Number(Boolean(left.special));
		const groupOrder = groups.get(left.group)! - groups.get(right.group)!;
		if (groupOrder) return groupOrder;
		return alphabetical ? left.label.localeCompare(right.label, "pt-BR", { sensitivity: "base" }) : 0;
	});
}
