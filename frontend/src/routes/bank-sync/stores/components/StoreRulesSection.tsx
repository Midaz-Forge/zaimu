import { LuTrash2 } from "react-icons/lu";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { FormSection } from "@/components/ui/FormSection";
import { useDeleteStoreRule } from "@/hooks/use-bank-sync";
import type { StoreRule } from "@/lib/api";
import { showToast } from "@/stores";
import { patternPositionPhrase } from "../../../../../../shared/pattern-position";

/** What the user already answered; removing a rule keeps the store of the purchases that received it. */
export function StoreRulesSection({ rules }: { rules: StoreRule[] }) {
	const remove = useDeleteStoreRule();
	if (!rules.length) return null;
	return (
		<FormSection
			summary={rules.length === 1 ? "1 regra" : `${rules.length} regras`}
			title="Regras criadas"
		>
			<ul aria-label="Regras criadas" className="grid gap-2">
				{rules.map(rule => (
					<li className="flex min-w-0 items-center gap-3 rounded-xl border p-3" key={rule.id}>
						<div className="min-w-0 flex-1">
							<p className="font-medium break-words">
								{patternPositionPhrase(rule.position, rule.description)}
							</p>
							<p className="text-muted-foreground text-sm">{rule.storeName ?? "Ignorada"}</p>
						</div>
						<ConfirmActionButton
							aria-label={`Excluir regra de ${rule.description}`}
							className="cursor-pointer"
							confirmation="Excluir esta regra? As compras já preenchidas mantêm a loja."
							disabled={remove.isPending}
							onConfirm={() =>
								remove.mutate(rule.id, {
									onSuccess: () => showToast("Regra excluída.", "positive"),
								})
							}
							size="icon-sm"
							variant="destructive"
						>
							<LuTrash2 />
						</ConfirmActionButton>
					</li>
				))}
			</ul>
		</FormSection>
	);
}
