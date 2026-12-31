import {
	isPatternPosition,
	PATTERN_POSITION_LABELS,
	PATTERN_POSITIONS,
	type PatternPosition,
} from "../../../../shared/pattern-position";
import { CustomSelect } from "./CustomSelect";

const options = PATTERN_POSITIONS.map(value => ({ label: PATTERN_POSITION_LABELS[value], value }));

/** Shared position selector for store and tax rules: start, end, anywhere or the whole description. */
export function PatternPositionSelect({
	disabled,
	label = "Posição",
	onChange,
	value,
}: {
	disabled?: boolean;
	label?: string;
	onChange: (value: PatternPosition) => void;
	value: PatternPosition;
}) {
	return (
		<CustomSelect
			disabled={disabled}
			label={label}
			onValueChange={next => {
				if (isPatternPosition(next)) onChange(next);
			}}
			options={options}
			placeholder="Escolha a posição"
			value={value}
		/>
	);
}
