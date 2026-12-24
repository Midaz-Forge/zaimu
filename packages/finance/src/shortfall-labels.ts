/** Names for the projected movements listed under an account shortfall. */
export function cardStatementLabel(card?: { institutionName?: null | string; name?: null | string }) {
	const name = card?.name || card?.institutionName;
	return name ? `Fatura ${name}` : "Fatura do cartão";
}

export function shortfallMovementName(row: object) {
	const { description, label } = row as { description?: null | string; label?: string };
	return description?.trim() || label;
}
