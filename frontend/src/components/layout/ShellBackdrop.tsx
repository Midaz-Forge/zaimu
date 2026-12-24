import type { CSSProperties } from "react";

/**
 * Soft glow of radius `radius`, shaped like a heavily blurred disc. It is a gradient on purpose: a `filter: blur()`
 * or any motion behind the glass surfaces makes the whole screen be composited again on every frame.
 */
const glow = (color: string, radius: number, position: CSSProperties): CSSProperties => {
	const stop = (opacity: number, at: number) =>
		`color-mix(in oklab, ${color} ${opacity}%, transparent) ${at}%`;
	return {
		background: `radial-gradient(closest-side, ${[stop(100, 0), stop(85, 35), stop(48, 57), stop(16, 76), "transparent 100%"].join(", ")})`,
		height: radius * 2,
		pointerEvents: "none",
		position: "absolute",
		width: radius * 2,
		...position,
	};
};

/** Ambient blobs behind every screen, as in the Zaimu design. */
export function ShellBackdrop() {
	return (
		<>
			<div style={glow("oklch(0.4 0.08 282 / .12)", 560, { left: "calc(12% - 240px)", top: -460 })} />
			<div style={glow("oklch(0.5 0.04 85 / .05)", 500, { right: -400, top: 280 })} />
			<div style={glow("oklch(0.4 0.06 290 / .08)", 540, { left: -380, top: 1040 })} />
		</>
	);
}

export const shellFont = "'Figtree Variable','Figtree',ui-sans-serif,system-ui,sans-serif";
