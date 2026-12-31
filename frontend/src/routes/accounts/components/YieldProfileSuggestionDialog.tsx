import { useMutation } from "@tanstack/react-query";
import { pickTaxModes } from "@zaimu/finance/yield-tax";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { CheckboxField } from "@/components/ui/CheckboxField";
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
import { postFinancialAccountsYieldProfileProposals } from "@/lib/api";
import { showToast } from "@/stores";
import { YieldRateFields } from "./YieldRateFields";

/** Suggests a new account profile to the global catalog; an admin reviews before it becomes available. */
export function YieldProfileSuggestionDialog({
	institution,
	onClose,
	onSubmitted,
}: {
	/** Institution the suggestion may be restricted to. */
	institution?: { id: string; name: string };
	onClose: () => void;
	onSubmitted?: () => void;
}) {
	const [name, setName] = useState("");
	const [restricted, setRestricted] = useState(Boolean(institution));
	const [fixedRate, setFixedRate] = useState("");
	const [period, setPeriod] = useState<"MONTHLY" | "YEARLY">("MONTHLY");
	const [referenceType, setReferenceType] = useState<"" | "CDI" | "SELIC" | "IPCA" | "TR">("CDI");
	const [referencePercentage, setReferencePercentage] = useState("100");
	const [taxIds, setTaxIds] = useState<string[]>([]);
	const [taxRate, setTaxRate] = useState("");
	const [taxModes, setTaxModes] = useState<Record<string, "DAILY" | "ON_REDEMPTION">>({});
	const submit = useMutation({
		meta: { cacheOperations: ["account"] },
		mutationFn: () =>
			postFinancialAccountsYieldProfileProposals({
				body: {
					institutionId: restricted ? (institution?.id ?? null) : null,
					kind: "CREATE",
					name: name.trim(),
					yieldFixedRate: fixedRate ? Number(fixedRate) : null,
					yieldPeriod: fixedRate ? period : null,
					yieldReferencePercentage: referenceType ? Number(referencePercentage) : null,
					yieldReferenceType: referenceType || null,
					yieldTaxIds: taxIds,
					yieldTaxModes: pickTaxModes(taxModes, [...taxIds, ...(taxRate !== "" ? ["fixed"] : [])]),
					yieldTaxRate: taxRate === "" ? null : Number(taxRate),
				},
			}).then(result => result.data),
		onError: error => showToast(error.message, "negative"),
		onSuccess: () => {
			showToast("Sugestão enviada para revisão.", "positive");
			onSubmitted?.();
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
					<DialogTitle>Sugerir perfil de conta</DialogTitle>
					<DialogDescription>
						A sugestão fica pendente até um administrador aprovar. Aprovada, ela fica disponível
						para qualquer usuário escolher nos períodos.
					</DialogDescription>
				</DialogHeader>
				<form
					className="flex min-h-0 min-w-0 flex-1 flex-col gap-5"
					onSubmit={event => {
						event.preventDefault();
						// React events cross portals: never submit the account form behind this dialog.
						event.stopPropagation();
						if (complete && !submit.isPending) submit.mutate();
					}}
				>
					<DialogBody>
						<FormField
							autoComplete="off"
							id="yield-profile-suggestion-name"
							label="Nome do perfil"
							maxLength={100}
							name="yield-profile-suggestion-name"
							onChange={event => setName(event.currentTarget.value)}
							placeholder="Ex: Cofrinho Turbinado"
							required
							type="text"
							value={name}
						/>
						{institution && (
							<CheckboxField
								checkboxProps={{
									checked: restricted,
									id: "yield-profile-suggestion-restricted",
									onCheckedChange: checked => setRestricted(checked === true),
								}}
							>
								<span>Usar somente em contas de {institution.name}</span>
							</CheckboxField>
						)}
						<YieldRateFields
							allowReference
							fixedRate={fixedRate}
							idPrefix="yield-profile-suggestion"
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
						<Button disabled={!complete || submit.isPending} type="submit">
							{submit.isPending ? <CatSpinner size={20} /> : null}
							{submit.isPending ? "Enviando…" : "Enviar sugestão"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
