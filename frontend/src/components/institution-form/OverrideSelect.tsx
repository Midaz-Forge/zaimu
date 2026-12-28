import { CustomSelect } from "@/components/ui/CustomSelect";

const INHERIT = "__institution__";

/** Selector of one rule: the default it follows while not informed comes first, naming its current value. */
export function OverrideSelect<Value extends boolean | string | null>({
	disabled,
	inherited,
	label,
	onChange,
	options,
	value,
}: {
	disabled?: boolean;
	/** Readable value in effect by default: the institution's for a profile, the general one for an institution. */
	inherited: string;
	label: string;
	/** `undefined` returns the rule to the default. */
	onChange: (value: Value | undefined) => void;
	options: { label: string; special?: boolean; value: Value }[];
	/** `undefined` while the rule follows the default. */
	value: Value | undefined;
}) {
	return (
		<CustomSelect
			disabled={disabled}
			label={label}
			onValueChange={next => onChange(options.find(option => String(option.value) === next)?.value)}
			options={[
				{ label: `Padrão (${inherited})`, special: true, value: INHERIT },
				...options.map(option => ({ ...option, value: String(option.value) })),
			]}
			placeholder="Ex: Padrão"
			value={value === undefined ? INHERIT : String(value)}
		/>
	);
}

/** Label of the option holding a value, for `inherited`. */
export const optionLabel = <Value,>(options: { label: string; value: Value }[], value: Value) =>
	options.find(option => option.value === value)?.label ?? "Não definido";
