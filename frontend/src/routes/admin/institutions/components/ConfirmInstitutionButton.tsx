import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { LuCheck } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { CatSpinner } from "@/components/ui/ZaimuLoader";
import { postFinancialInstitutionsReviewCatalogByIdProposal, type ReservedInstitution } from "@/lib/api";
import { captureCacheMutation, invalidateMutationCache, mutationCacheMeta } from "@/lib/mutation-cache";
import { showToast } from "@/stores";

/** Publishes an institution found by bank sync as it is; its rules keep following the defaults. */
export function ConfirmInstitutionButton({ institution }: { institution: ReservedInstitution }) {
	const queryClient = useQueryClient();
	const [pending, setPending] = useState(false);
	const confirm = async () => {
		const start = captureCacheMutation();
		setPending(true);
		try {
			await postFinancialInstitutionsReviewCatalogByIdProposal({
				body: {},
				path: { id: institution.id },
			});
			showToast(`${institution.name} confirmada e publicada no catálogo`, "positive");
			await invalidateMutationCache(queryClient, start, {
				...mutationCacheMeta("institution"),
				awaitRefetch: true,
			});
		} catch (error) {
			showToast(
				error instanceof Error ? error.message : "Não foi possível confirmar a instituição",
				"negative",
			);
		} finally {
			setPending(false);
		}
	};
	return (
		<Button
			aria-label={`Confirmar ${institution.name}`}
			disabled={pending}
			onClick={() => void confirm()}
			size="sm"
			type="button"
		>
			{pending ? <CatSpinner size={16} /> : <LuCheck />}
			Confirmar
		</Button>
	);
}
