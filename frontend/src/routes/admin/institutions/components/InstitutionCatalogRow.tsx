import { useState } from "react";
import { LuMerge, LuPencil } from "react-icons/lu";
import { definedRuleLabels } from "@/components/institution-form";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { countryName } from "@/lib/countries";
import { InstitutionFormDialog } from "./InstitutionFormDialog";
import { MaterializedInstitutionMerge } from "./MaterializedInstitutionMerge";
import type { AdminInstitution } from "./types";

export function InstitutionCatalogRow({
	approvedInstitutions,
	institution,
}: {
	approvedInstitutions: AdminInstitution[];
	institution: AdminInstitution;
}) {
	const [merging, setMerging] = useState(false);
	const defined = definedRuleLabels(institution);
	return (
		<article className="grid min-w-0 gap-3 rounded-xl border p-4">
			<div className="flex min-w-0 flex-wrap items-center gap-3">
				<div className="min-w-0 flex-1 space-y-1">
					<h3 className="font-semibold break-words">{institution.name}</h3>
					{!!institution.aliases?.length && (
						<p className="text-muted-foreground text-sm break-words">
							Também conhecida como {institution.aliases.join(", ")}
						</p>
					)}
					<p className="text-muted-foreground text-sm break-words">
						Versão {institution.version ?? 1}
					</p>
					<p className="text-muted-foreground text-sm break-words">
						{institution.operatingCountryCodes?.length
							? institution.operatingCountryCodes.map(code => countryName(code)).join("; ")
							: "Países não informados"}
					</p>
					<p className="text-muted-foreground text-sm break-words">
						{defined.length
							? `Regras definidas: ${defined.join(", ")}`
							: "Todas as regras seguem o padrão"}
					</p>
				</div>
				<ActionGroup>
					<Button
						aria-expanded={merging}
						onClick={() => setMerging(value => !value)}
						size="sm"
						type="button"
						variant="outline"
					>
						<LuMerge />
						Mesclar
					</Button>
					<InstitutionFormDialog
						institution={institution}
						trigger={
							<Button
								aria-label={`Configurar ${institution.name}`}
								size="icon-sm"
								variant="outline"
							>
								<LuPencil />
							</Button>
						}
					/>
				</ActionGroup>
			</div>
			{merging && (
				<MaterializedInstitutionMerge
					approvedInstitutions={approvedInstitutions}
					institution={institution}
					onDone={() => setMerging(false)}
				/>
			)}
		</article>
	);
}
