import {
	isPatternPosition,
	PATTERN_POSITION_LABELS,
	PATTERN_POSITIONS,
	type PatternPosition,
} from "../../../../shared/pattern-position";
import { CustomSelect } from "./CustomSelect";

const options = (positions: readonly PatternPosition[]) =>
	positions.map(value => ({ label: PATTERN_POSITION_LABELS[value], value }));

/** Shared position selector for store and tax rules: start, end, anywhere or the whole description. */
export function PatternPositionSelect({
	disabled,
	label = "Posição",
	onChange,
	positions = PATTERN_POSITIONS,
	value,
}: {
	disabled?: boolean;
	label?: string;
	onChange: (value: PatternPosition) => void;
	/** Offered in this order, first shown first; only the ones that fit the rule. */
	positions?: readonly PatternPosition[];
	value: PatternPosition;
}) {
	return (
		<CustomSelect
			disabled={disabled}
			label={label}
			onValueChange={next => {
				if (isPatternPosition(next)) onChange(next);
			}}
			options={options(positions)}
			placeholder="Escolha a posição"
			value={value}
		/>
	);
}
