import { CheckboxField } from "@/components/ui/CheckboxField";
import { YieldRateFields, type YieldRateFieldsProps } from "./YieldRateFields";

export function AccountYieldFields({
	activeProfileName,
	enabled,
	onEnabledChange,
	...rates
}: YieldRateFieldsProps & {
	/** Account profile in force today: this rule only applies outside its periods. */
	activeProfileName?: string;
	enabled: boolean;
	onEnabledChange: (enabled: boolean) => void;
}) {
	return (
		<div className="bg-muted/35 grid gap-4 rounded-2xl border p-4">
			{activeProfileName && (
				<p className="text-muted-foreground text-sm">
					O perfil <strong className="text-foreground">{activeProfileName}</strong> está em vigor. O
					rendimento abaixo vale fora dos períodos dele, que você altera em “Perfil da conta”, nas
					ações da conta.
				</p>
			)}
			<CheckboxField
				align="start"
				checkboxProps={{
					checked: enabled,
					id: "account-yield-enabled",
					onCheckedChange: checked => onEnabledChange(checked === true),
				}}
			>
				<span>
					<strong className="block">Customizar rendimento</strong>
					<span className="text-muted-foreground">
						O rendimento é automático com base nas regras da instituição, mas pode ser
						customizado.
					</span>
				</span>
			</CheckboxField>
			{enabled && <YieldRateFields idPrefix="account-yield" {...rates} />}
		</div>
	);
}
