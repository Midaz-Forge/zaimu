import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { putFinancialInstitutionsByIdProfilePeriods } from "@/lib/api";
import { runBackgroundModalAction } from "@/lib/background-modal-actions";
import { type ProfileChange, type ProfileOption, ProfilePeriodsEditor } from "./ProfilePeriodsEditor";

export function InstitutionProfilePeriods({
	children,
	history,
	institutionId,
	onCancel,
	onSaved,
	profiles,
}: {
	children?: ReactNode;
	history: ProfileChange[];
	institutionId: string;
	onCancel: () => void;
	onSaved: () => void;
	profiles: ProfileOption[];
}) {
	const client = useQueryClient();
	return (
		<ProfilePeriodsEditor
			history={history}
			onCancel={onCancel}
			onSave={periods =>
				runBackgroundModalAction({
					cache: { client, operations: ["institution", "account"] },
					close: onSaved,
					conflictKey: `institution-periods:${institutionId}`,
					failureMessage: "Não foi possível salvar os períodos de perfil.",
					loadingMessage: "Salvando períodos e recalculando rendimento...",
					recovery: {
						entityId: institutionId,
						kind: `institution-periods:${institutionId}`,
						payload: {},
					},
					run: () =>
						putFinancialInstitutionsByIdProfilePeriods({
							body: { periods },
							path: { id: institutionId },
						}).then(result => result.data),
					successMessage: "Períodos de perfil salvos.",
				})
			}
			profiles={profiles}
		>
			{children}
		</ProfilePeriodsEditor>
	);
}
