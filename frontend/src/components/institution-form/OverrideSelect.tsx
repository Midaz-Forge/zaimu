import { CustomSelect } from "@/components/ui/CustomSelect";

const INHERIT = "__institution__";

/** Selector of one profile rule: the institution default comes first, naming its current value. */
export function OverrideSelect<Value extends boolean | string | null>({
	disabled,
	inherited,
	label,
	onChange,
	options,
	value,
}: {
	disabled?: boolean;
	/** Readable value the institution uses today. */
	inherited: string;
	label: string;
	/** `undefined` returns the rule to the institution default. */
	onChange: (value: Value | undefined) => void;
	options: { label: string; special?: boolean; value: Value }[];
	/** `undefined` while the profile follows the institution. */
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
