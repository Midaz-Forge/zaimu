import { CheckboxField } from "@/components/ui/CheckboxField";
import { FormSection } from "@/components/ui/FormSection";
import { INSTITUTION_ACCOUNT_TYPE_OPTIONS } from "@/lib/account-types";
import { defaultValue } from "./card-rules-summary";
import { effectiveAccountTypes } from "./proposal";
import type { InstitutionFormState } from "./types";

export function AccountTypesSection({
	disabled,
	onChange,
	state,
}: {
	disabled: boolean;
	onChange: (patch: Partial<InstitutionFormState>) => void;
	state: InstitutionFormState;
}) {
	const selected = effectiveAccountTypes(state);
	const summary =
		state.accountTypes === null
			? defaultValue("Todos os tipos")
			: selected.length === 0
				? "Nenhum tipo informado"
				: selected.length === INSTITUTION_ACCOUNT_TYPE_OPTIONS.length
					? "Todos os tipos"
					: INSTITUTION_ACCOUNT_TYPE_OPTIONS.filter(option => selected.includes(option.value))
							.map(option => option.label)
							.join("; ");
	return (
		<FormSection summary={summary} title="Tipos de conta">
			<CheckboxField
				checkboxProps={{
					checked: state.accountTypes === null,
					disabled,
					onCheckedChange: checked =>
						onChange({ accountTypes: checked === true ? null : selected }),
				}}
			>
				Padrão (todos os tipos)
			</CheckboxField>
			<p className="text-muted-foreground text-sm">
				{state.accountTypes === null
					? "Desmarque para informar os tipos que a instituição realmente oferece."
					: "Deixe marcados só os tipos que a instituição oferece. Pelo menos um tipo é necessário para salvar."}
			</p>
			<div className="grid gap-1 sm:grid-cols-2">
				{INSTITUTION_ACCOUNT_TYPE_OPTIONS.map(option => {
					const checked = selected.includes(option.value);
					return (
						<CheckboxField
							checkboxProps={{
								checked,
								disabled: disabled || state.accountTypes === null,
								onCheckedChange: value =>
									onChange({
										accountTypes: value
											? [...selected, option.value]
											: selected.filter(type => type !== option.value),
									}),
							}}
							key={option.value}
						>
							{option.label}
						</CheckboxField>
					);
				})}
			</div>
		</FormSection>
	);
}
