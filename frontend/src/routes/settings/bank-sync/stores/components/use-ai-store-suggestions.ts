import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useAiEnabled } from "@/components/ai/use-ai-enabled";
import { type AiStoreSuggestion, bankSyncApi, type MissingStoreGroup } from "@/lib/api";
import { showToast } from "@/stores";

/** Most descriptions the server takes at once. */
const BATCH = 100;

/** Asks AI for the descriptions nothing else explains, one batch per click and never the same one twice. */
export function useAiStoreSuggestions(groups: readonly MissingStoreGroup[]) {
	const enabled = useAiEnabled();
	const [answers, setAnswers] = useState<ReadonlyMap<string, AiStoreSuggestion | null>>(new Map());
	const pending = groups.filter(group => group.aiEligible && !group.suggestion && !answers.has(group.key));
	const ask = useMutation({
		mutationFn: bankSyncApi.suggestStores,
		onError: error =>
			showToast(error instanceof Error ? error.message : "A IA não respondeu.", "negative"),
		onSuccess: (suggestions, keys) => {
			const byKey = new Map(suggestions.map(suggestion => [suggestion.key, suggestion]));
			setAnswers(
				current => new Map([...current, ...keys.map(key => [key, byKey.get(key) ?? null] as const)]),
			);
			showToast(
				suggestions.length
					? `${suggestions.length} ${suggestions.length === 1 ? "sugestão" : "sugestões"} da IA para revisar.`
					: "A IA não reconheceu nenhuma dessas lojas.",
				"info",
			);
		},
	});
	return {
		answers,
		ask: () => ask.mutate(pending.slice(0, BATCH).map(group => group.key)),
		canAsk: enabled && pending.length > 0,
		isPending: ask.isPending,
	};
}
