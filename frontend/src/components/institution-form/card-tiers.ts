const key = (tier: string) => tier.trim().toLocaleLowerCase("pt-BR");

/** Card tiers typed as a comma-separated list, trimmed and deduplicated ignoring case. */
export function parseCardTiers(text: string) {
	const seen = new Set<string>();
	return text
		.split(",")
		.map(tier => tier.trim())
		.filter(tier => {
			if (!tier) return false;
			const normalized = key(tier);
			if (seen.has(normalized)) return false;
			seen.add(normalized);
			return true;
		});
}

export const cardTiersValue = (tiers?: string[]) => (tiers ?? []).join(", ");
