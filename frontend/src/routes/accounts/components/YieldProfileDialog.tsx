import { useMutation, useQuery } from "@tanstack/react-query";
import { pickTaxModes, resolveTaxModes } from "@zaimu/finance/yield-tax";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/Dialog";
import { FormField } from "@/components/ui/FormField";
import { CatSpinner } from "@/components/ui/ZaimuLoader";
import {
	type GetFinancialAccountsYieldProfilesResponse,
	getFinancialInstitutions,
	postFinancialAccountsYieldProfiles,
	putFinancialAccountsYieldProfilesById,
} from "@/lib/api";
import { showToast } from "@/stores";
import { useAuthStore } from "@/stores/auth";
import { YieldRateFields } from "./YieldRateFields";

export type YieldProfile = GetFinancialAccountsYieldProfilesResponse[number];

const ANY_INSTITUTION = "any";

/** Admin dialog that creates or edits one profile of the global catalog. */
export function YieldProfileDialog({
	onClose,
	onSaved,
	profile,
}: {
	onClose: () => void;
	onSaved?: (profile: YieldProfile) => void;
	profile?: YieldProfile;
}) {
	const userId = useAuthStore(state => state.user?.id);
	const institutions = useQuery({
		queryFn: () => getFinancialInstitutions({}).then(result => result.data),
		queryKey: ["institutions", userId],
	});
	const [name, setName] = useState(profile?.name ?? "");
	const [institutionId, setInstitutionId] = useState(profile?.institutionId ?? ANY_INSTITUTION);
	const [fixedRate, setFixedRate] = useState(String(profile?.yieldFixedRate ?? ""));
	const [period, setPeriod] = useState<"MONTHLY" | "YEARLY">(profile?.yieldPeriod ?? "MONTHLY");
	const [referenceType, setReferenceType] = useState<"" | "CDI" | "SELIC" | "IPCA" | "TR">(
		profile?.yieldReferenceType ?? "",
	);
	const [referencePercentage, setReferencePercentage] = useState(
		String(profile?.yieldReferencePercentage ?? 100),
	);
	const [taxIds, setTaxIds] = useState<string[]>(profile?.yieldTaxIds ?? []);
	const [taxRate, setTaxRate] = useState(String(profile?.yieldTaxRate ?? ""));
	const [taxModes, setTaxModes] = useState<Record<string, "DAILY" | "ON_REDEMPTION">>(
		resolveTaxModes(profile, [
			...(profile?.yieldTaxIds ?? []),
			...(profile?.yieldTaxRate ? ["fixed"] : []),
		]),
	);
	const save = useMutation({
		meta: { cacheOperations: ["account"] },
		mutationFn: async () => {
			const body = {
				institutionId: institutionId === ANY_INSTITUTION ? null : institutionId,
				name: name.trim(),
				yieldFixedRate: fixedRate ? Number(fixedRate) : null,
				yieldPeriod: fixedRate ? period : null,
				yieldReferencePercentage: referenceType ? Number(referencePercentage) : null,
				yieldReferenceType: referenceType || null,
				yieldTaxIds: taxIds,
				yieldTaxModes: pickTaxModes(taxModes, [...taxIds, ...(taxRate !== "" ? ["fixed"] : [])]),
				yieldTaxRate: taxRate === "" ? null : Number(taxRate),
			};
			const result = profile
				? await putFinancialAccountsYieldProfilesById({ body, path: { id: profile.id } })
				: await postFinancialAccountsYieldProfiles({ body });
			return result.data;
		},
		onError: error => showToast(error.message, "negative"),
		onSuccess: saved => {
			showToast(profile ? "Perfil atualizado." : "Perfil criado.", "positive");
			onSaved?.(saved);
			onClose();
		},
	});
	const complete =
		Boolean(name.trim()) &&
		(Number(fixedRate) > 0 || (Boolean(referenceType) && Number(referencePercentage) > 0));
	return (
		<Dialog onOpenChange={open => !open && onClose()} open>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>{profile ? "Editar perfil de conta" : "Novo perfil de conta"}</DialogTitle>
					<DialogDescription>
						{profile
							? "Mudar as taxas recalcula todos os períodos que já usam este perfil."
							: "Defina o rendimento que vale nos períodos em que o perfil estiver em vigor."}
					</DialogDescription>
				</DialogHeader>
				<form
					className="flex min-h-0 min-w-0 flex-1 flex-col gap-5"
					onSubmit={event => {
						event.preventDefault();
						// React events cross portals: never submit the account form behind this dialog.
						event.stopPropagation();
						if (complete && !save.isPending) save.mutate();
					}}
				>
					<DialogBody>
						<FormField
							autoComplete="off"
							id="yield-profile-name"
							label="Nome do perfil"
							maxLength={100}
							name="yield-profile-name"
							onChange={event => setName(event.currentTarget.value)}
							placeholder="Ex: Cofrinho Turbinado"
							required
							type="text"
							value={name}
						/>
						<CustomSelect
							isLoading={institutions.isPending}
							label="Instituição"
							onValueChange={setInstitutionId}
							options={[
								{ label: "Qualquer instituição", value: ANY_INSTITUTION },
								...(institutions.data ?? []).map(institution => ({
									label: institution.name,
									value: institution.id,
								})),
							]}
							placeholder="Qualquer instituição"
							value={institutionId}
						/>
						<YieldRateFields
							allowReference
							fixedRate={fixedRate}
							idPrefix="yield-profile"
							onFixedRateChange={setFixedRate}
							onPeriodChange={setPeriod}
							onReferencePercentageChange={setReferencePercentage}
							onReferenceTypeChange={setReferenceType}
							onTaxIdsChange={setTaxIds}
							onTaxModesChange={setTaxModes}
							onTaxRateChange={setTaxRate}
							period={period}
							referencePercentage={referencePercentage}
							referenceType={referenceType}
							taxIds={taxIds}
							taxModes={taxModes}
							taxRate={taxRate}
						/>
					</DialogBody>
					<DialogFooter>
						<Button onClick={onClose} type="button" variant="outline">
							Descartar
						</Button>
						<Button disabled={!complete || save.isPending} type="submit">
							{save.isPending ? <CatSpinner size={20} /> : null}
							{save.isPending ? "Salvando…" : "Salvar"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
