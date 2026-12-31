import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/Dialog";
import { FormFieldRow } from "@/components/ui/FormFieldRow";
import { Input } from "@/components/ui/Input";
import { NumericField } from "@/components/ui/NumericField";
import { PatternPositionSelect } from "@/components/ui/PatternPositionSelect";
import { RequiredMark } from "@/components/ui/RequiredMark";
import { CatSpinner } from "@/components/ui/ZaimuLoader";
import {
	type GetAdminCardTaxRulesStatus200,
	postAdminCardTaxRules,
	putAdminCardTaxRulesById,
} from "@/lib/api";
import { mutationCacheMeta } from "@/lib/mutation-cache";
import { showToast } from "@/stores";
import { DEFAULT_PATTERN_POSITION, type PatternPosition } from "../../../../../../shared/pattern-position";

type CardTaxRule = GetAdminCardTaxRulesStatus200[number];

export function CardTaxRuleEditor({ rule, onClose }: { rule: CardTaxRule | null; onClose: () => void }) {
	const queryClient = useQueryClient();
	const [countryCode, setCountryCode] = useState(rule?.countryCode ?? "BR");
	const [currency, setCurrency] = useState(rule?.currency ?? "BRL");
	const [code, setCode] = useState(rule?.code ?? "IOF_INTERNATIONAL");
	const [name, setName] = useState(rule?.name ?? "");
	const [ratePercent, setRatePercent] = useState(rule ? String(rule.ratePercent).replace(".", ",") : "3,5");
	const [descriptionPattern, setDescriptionPattern] = useState(rule?.descriptionPattern ?? "\\biof\\b");
	const [descriptionPosition, setDescriptionPosition] = useState<PatternPosition>(
		rule?.descriptionPosition ?? DEFAULT_PATTERN_POSITION,
	);
	const [exclusionPattern, setExclusionPattern] = useState(rule?.exclusionPattern ?? "");
	const [exclusionPosition, setExclusionPosition] = useState<PatternPosition>(
		rule?.exclusionPosition ?? DEFAULT_PATTERN_POSITION,
	);
	const [feeName, setFeeName] = useState(rule ? (rule.feeName ?? "") : "IOF");
	const [error, setError] = useState("");
	const save = useMutation({
		meta: mutationCacheMeta("tax"),
		mutationFn: () => {
			const body = {
				code: code.trim(),
				countryCode: countryCode.trim(),
				currency: currency.trim(),
				descriptionPattern,
				descriptionPosition,
				exclusionPattern: exclusionPattern.trim() || null,
				exclusionPosition,
				feeName: feeName.trim() || null,
				isActive: rule?.isActive ?? true,
				name: name.trim(),
				ratePercent: Number(ratePercent.replace(",", ".")),
			};
			return rule
				? putAdminCardTaxRulesById({ body, path: { id: rule.id } }).then(result => result.data)
				: postAdminCardTaxRules({ body }).then(result => result.data);
		},
		onError: error => setError(error.message),
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: ["admin-card-tax-rules"] });
			showToast("Regra de imposto salva.", "positive");
			onClose();
		},
	});
	return (
		<Dialog
			onOpenChange={open => {
				if (!open && !save.isPending) onClose();
			}}
			open
		>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						{rule ? "Editar regra de imposto" : "Cadastrar regra de imposto"}
					</DialogTitle>
					<DialogDescription>
						Define a alíquota e a identificação do imposto por país e moeda do cartão. Fora dos
						países cadastrados, nenhum lançamento é associado automaticamente.
					</DialogDescription>
				</DialogHeader>
				<form
					className="flex min-h-0 flex-1 flex-col gap-6"
					onSubmit={event => {
						event.preventDefault();
						setError("");
						save.mutate();
					}}
				>
					<DialogBody>
						<div className="grid gap-4">
							<FormFieldRow>
								<label className="grid gap-2" htmlFor="card-tax-country">
									<span>
										País <RequiredMark />
									</span>
									<Input
										id="card-tax-country"
										maxLength={2}
										name="card-tax-country"
										onChange={event => setCountryCode(event.currentTarget.value)}
										placeholder="BR"
										required
										value={countryCode}
									/>
								</label>
								<label className="grid gap-2" htmlFor="card-tax-currency">
									<span>
										Moeda <RequiredMark />
									</span>
									<Input
										id="card-tax-currency"
										maxLength={3}
										name="card-tax-currency"
										onChange={event => setCurrency(event.currentTarget.value)}
										placeholder="BRL"
										required
										value={currency}
									/>
								</label>
							</FormFieldRow>
							<FormFieldRow>
								<label className="grid gap-2" htmlFor="card-tax-code">
									<span>
										Código <RequiredMark />
									</span>
									<Input
										id="card-tax-code"
										maxLength={40}
										name="card-tax-code"
										onChange={event => setCode(event.currentTarget.value)}
										placeholder="IOF_INTERNATIONAL"
										required
										value={code}
									/>
								</label>
								<NumericField
									decimalScale={4}
									id="card-tax-rate"
									label="Alíquota"
									onValueChange={setRatePercent}
									placeholder="3,5"
									required
									suffix="%"
									value={ratePercent}
								/>
							</FormFieldRow>
							<label className="grid gap-2" htmlFor="card-tax-name">
								<span>
									Nome <RequiredMark />
								</span>
								<Input
									id="card-tax-name"
									maxLength={100}
									name="card-tax-name"
									onChange={event => setName(event.currentTarget.value)}
									placeholder="IOF de compra internacional"
									required
									value={name}
								/>
							</label>
							<label className="grid gap-2" htmlFor="card-tax-fee-name">
								<span>Nome da taxa na compra</span>
								<Input
									id="card-tax-fee-name"
									maxLength={100}
									name="card-tax-fee-name"
									onChange={event => setFeeName(event.currentTarget.value)}
									placeholder="IOF"
									value={feeName}
								/>
								<span className="text-muted-foreground text-xs">
									Nome que a taxa recebe ao ser conciliada automaticamente. Deve casar com o
									padrão da descrição. Vazio mantém a descrição do banco.
								</span>
							</label>
							<label className="grid gap-2" htmlFor="card-tax-description">
								<span>
									Padrão da descrição <RequiredMark />
								</span>
								<Input
									id="card-tax-description"
									maxLength={200}
									name="card-tax-description"
									onChange={event => setDescriptionPattern(event.currentTarget.value)}
									placeholder="\biof\b"
									required
									value={descriptionPattern}
								/>
								<span className="text-muted-foreground text-xs">
									Expressão regular sem acentos, aplicada à descrição do lançamento na
									posição escolhida.
								</span>
							</label>
							<PatternPositionSelect
								label="Posição do padrão da descrição"
								onChange={setDescriptionPosition}
								value={descriptionPosition}
							/>
							<label className="grid gap-2" htmlFor="card-tax-exclusion">
								<span>Padrão de exclusão</span>
								<Input
									id="card-tax-exclusion"
									maxLength={200}
									name="card-tax-exclusion"
									onChange={event => setExclusionPattern(event.currentTarget.value)}
									placeholder="\b(parcel|rotativ|diari|adicional)\w*"
									value={exclusionPattern}
								/>
								<span className="text-muted-foreground text-xs">
									Lançamentos que casam com este padrão não são associados, como
									parcelamento e rotativo.
								</span>
							</label>
							{exclusionPattern.trim() && (
								<PatternPositionSelect
									label="Posição do padrão de exclusão"
									onChange={setExclusionPosition}
									value={exclusionPosition}
								/>
							)}
							{error && (
								<p className="text-destructive" role="alert">
									{error}
								</p>
							)}
						</div>
					</DialogBody>
					<DialogFooter>
						<ActionGroup>
							<Button
								disabled={save.isPending}
								onClick={onClose}
								type="button"
								variant="outline"
							>
								Descartar
							</Button>
							<Button disabled={save.isPending} type="submit">
								{save.isPending ? <CatSpinner size={20} /> : null}
								{save.isPending ? "Salvando..." : "Salvar"}
							</Button>
						</ActionGroup>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
