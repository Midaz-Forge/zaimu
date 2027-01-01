import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button";

interface ChartStepperProps {
	label: string;
	max?: number;
	min: number;
	onChange: (value: number) => void;
	value: number;
}

/** Parses a typed period count, clamping it to the allowed range; empty or non-numeric text stays uncommitted. */
export function parsePeriodCount(raw: string, min: number, max = Number.POSITIVE_INFINITY) {
	if (!/^\d+$/.test(raw)) return null;
	return Math.min(max, Math.max(min, Number.parseInt(raw, 10)));
}

export function ChartStepper({ label, max, min, onChange, value }: ChartStepperProps) {
	const [draft, setDraft] = useState<string | null>(null);
	const cancelRef = useRef(false);
	const shown = draft ?? String(value);

	const update = (next: number | null) => {
		if (next !== null && next !== value) onChange(next);
	};
	const commit = (raw: string) => {
		setDraft(null);
		update(parsePeriodCount(raw, min, max));
	};
	const adjust = (delta: number) => {
		const base = draft === null ? value : (parsePeriodCount(draft, min, max) ?? value);
		setDraft(null);
		update(parsePeriodCount(String(base + delta), min, max));
	};

	return (
		<div
			style={{
				alignItems: "center",
				background: "rgba(255,255,255,.04)",
				border: "1px solid rgba(255,255,255,.1)",
				borderRadius: 12,
				display: "flex",
				gap: 2,
				height: 40,
				padding: "0 4px 0 14px",
			}}
		>
			<span style={{ color: "#a3a3b4", fontSize: 13, marginRight: 8 }}>{label}</span>
			<Button aria-label="Diminuir" onClick={() => adjust(-1)} size="icon-sm" variant="ghost">
				<svg
					fill="none"
					height="14"
					stroke="currentColor"
					strokeLinecap="round"
					strokeWidth="2.4"
					viewBox="0 0 24 24"
					width="14"
				>
					<path d="M5 12h14" />
				</svg>
			</Button>
			<input
				aria-label={`${label}: quantidade de períodos`}
				className="rounded-md py-0.5 text-center transition-colors placeholder:text-[#8b8b9e] hover:bg-white/[.06] focus-visible:bg-white/[.1] focus-visible:outline-none"
				inputMode="numeric"
				onBlur={event => {
					if (cancelRef.current) {
						cancelRef.current = false;
						setDraft(null);
						return;
					}
					commit(event.currentTarget.value);
				}}
				onChange={event => setDraft(event.currentTarget.value.replace(/\D/g, ""))}
				onFocus={event => {
					setDraft(String(value));
					event.currentTarget.select();
				}}
				onKeyDown={event => {
					if (event.key === "Enter") event.currentTarget.blur();
					if (event.key === "Escape") {
						cancelRef.current = true;
						event.currentTarget.blur();
					}
				}}
				placeholder={String(min)}
				style={{
					background: "transparent",
					border: "none",
					color: "#f4f4f8",
					fontSize: 14,
					fontVariantNumeric: "tabular-nums",
					fontWeight: 700,
					width: `calc(${Math.max(2, shown.length)}ch + 8px)`,
				}}
				type="text"
				value={shown}
			/>
			<Button aria-label="Aumentar" onClick={() => adjust(1)} size="icon-sm" variant="ghost">
				<svg
					fill="none"
					height="14"
					stroke="currentColor"
					strokeLinecap="round"
					strokeWidth="2.4"
					viewBox="0 0 24 24"
					width="14"
				>
					<path d="M5 12h14" />
					<path d="M12 5v14" />
				</svg>
			</Button>
		</div>
	);
}
