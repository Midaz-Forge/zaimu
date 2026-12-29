import type { CreditCardImportItem } from "@/lib/api";

type SyncPendency = NonNullable<CreditCardImportItem["syncPendencies"]>[number];

const labels: Record<SyncPendency, string> = {
	ANTICIPATION_WITHOUT_ORIGINAL: "falta vincular a compra original da antecipação",
	BANK_CHANGED_ENTRY: "o banco alterou um lançamento já registrado",
	CONFIRMATION: "confira os dados e aprove",
	EDITED: "você editou o item, que agora depende da sua aprovação",
	FOREIGN_CURRENCY: "moeda diferente da usada no destino",
	INVOICE_PAYMENT: "pagamento de fatura sem registro correspondente",
	LINKED_TO_REFUND: "aprove o reembolso vinculado para concluir esta antecipação",
	MISSING_CALENDAR: "o banco não informou as datas da fatura",
	MISSING_CURRENCY: "o banco não informou a moeda",
	MISSING_INSTALLMENTS: "o banco não informou as parcelas corretamente",
	MISSING_PURCHASE_DATE: "o banco não informou a data da compra",
	MISSING_TOTAL: "o banco não informou o valor total",
	POCKET_TRANSFER: "confirme a transferência sugerida para a poupança",
	POSSIBLE_DUPLICATE: "há um lançamento parecido",
	REFUND: "confirme a compra reembolsada",
};

export const syncPendencyLabel = (pendency: SyncPendency) => labels[pendency] ?? pendency;
