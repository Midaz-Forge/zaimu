/** Invoice settlements (payments and points redemptions) are never new card purchases, whatever the sign. */
export function isInvoicePayment(description: string) {
	const normalized = description
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/gu, "")
		.trim()
		.replace(/\s+/gu, " ");
	return /^(?:pagamento\b|pag(?:to)?\.?\s+(?:de\s+|da\s+)?fatura\b|debito automatico(?:\s+(?:de|da))?\s+fatura\b|resgate\s+pontos\b)/iu.test(
		normalized,
	);
}
