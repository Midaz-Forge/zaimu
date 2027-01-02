export interface NotificationPayload {
	connectionId?: string;
	event?: string;
	name?: string;
	proposalId?: string;
	reason?: string | null;
	rewardId?: string;
	shareId?: string;
	status?: string;
	transferId?: string;
}

const reviewResults: Record<string, string> = {
	APPROVED: "Aprovada",
	ASSOCIATED: "Associada",
	REJECTED: "Rejeitada",
};
const shareEvents: Record<string, string> = {
	ACCEPTED: "Convite de compartilhamento aceito",
	CONTACT_ACCEPTED: "Seu convite para conhecidos foi aceito",
	CONTACT_DECLINED: "Seu convite para conhecidos foi recusado",
	CONTACT_PENDING: "Alguém quer adicionar você aos conhecidos",
	CONTACT_REMOVED: "Uma pessoa removeu você dos conhecidos",
	DECLINED: "Convite de compartilhamento recusado",
	PENDING: "Você recebeu um convite de compartilhamento",
	REVOKED: "Compartilhamento revogado",
	RULES_CHANGED: "Regras de compartilhamento alteradas",
};
const debtConnectionEvents: Record<string, string> = {
	ACCEPTED: "Convite de dívida aceito",
	DECLINED: "Convite de dívida recusado",
	PENDING: "Você recebeu um convite para associar uma dívida",
};
const transferEvents: Record<string, string> = {
	ACCEPTED: "Convite de transferência de contas aceito",
	DECLINED: "Convite de transferência de contas recusado",
	PENDING: "Você recebeu um convite de transferência de contas",
};

/** Human text for a stored notification; unknown types and events fall back to a generic label. */
export function notificationText(type: string, payload: NotificationPayload) {
	const result = reviewResults[payload.status ?? ""] ?? "Revisada";
	switch (type) {
		case "CASHBACK_DUE":
			return `O cashback${payload.name ? ` de ${payload.name}` : ""} já caiu?`;
		case "CRYPTO_ASSET_REVIEW":
			return "Sugestão de criptomoeda aguarda revisão";
		case "CRYPTO_ASSET_REVIEW_RESULT":
			return `Resultado da sugestão de criptomoeda: ${result}`;
		case "INSTITUTION_REVIEW":
			return "Proposta institucional aguarda revisão";
		case "NETWORK_REVIEW":
			return "Proposta de rede cripto aguarda revisão";
		case "NETWORK_REVIEW_RESULT":
			return `Resultado da proposta de rede cripto: ${result}`;
		case "STORE_REVIEW":
			return "Sugestão de alteração de loja aguarda revisão";
		case "STORE_REVIEW_RESULT":
			return `Resultado da sugestão de loja: ${result}`;
		case "YIELD_PROFILE_REVIEW":
			return "Sugestão de perfil de conta aguarda revisão";
		case "YIELD_PROFILE_REVIEW_RESULT":
			return `Resultado da sugestão de perfil de conta: ${result}`;
		case "INSTITUTION_REVIEW_RESULT":
			return `Resultado da proposta: ${result}`;
		case "DATA_SHARE":
			return shareEvents[payload.event ?? ""] ?? "Atualização de compartilhamento";
		case "DEBT_CONNECTION":
			return debtConnectionEvents[payload.status ?? ""] ?? "Atualização de dívida compartilhada";
		case "ACCOUNT_TRANSFER":
			return transferEvents[payload.status ?? ""] ?? "Atualização de transferência de contas";
		default:
			return "Nova notificação";
	}
}
