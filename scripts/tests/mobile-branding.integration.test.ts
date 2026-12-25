import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";

const frontend = resolve(import.meta.dir, "../../frontend");
const res = resolve(frontend, "src-tauri/gen/android/app/src/main/res");
const read = (path: string) => readFileSync(resolve(frontend, path), "utf8");

/** First-row-independent check: does any pixel row hold the cat's yellow? Reads 8-bit RGBA PNGs. */
function hasBrandYellow(path: string) {
	const png = readFileSync(path);
	const width = png.readUInt32BE(16);
	const chunks: Buffer[] = [];
	for (let offset = 8; offset < png.length; offset += png.readUInt32BE(offset) + 12)
		if (png.toString("ascii", offset + 4, offset + 8) === "IDAT")
			chunks.push(png.subarray(offset + 8, offset + 8 + png.readUInt32BE(offset)));
	const data = inflateSync(Buffer.concat(chunks));
	const stride = width * 4;
	let previous = new Uint8Array(stride);
	for (let start = 0; start < data.length; start += stride + 1) {
		const filter = data[start];
		const row = new Uint8Array(data.subarray(start + 1, start + 1 + stride));
		for (let index = 0; index < stride; index++) {
			const left = index < 4 ? 0 : row[index - 4];
			const up = previous[index];
			const corner = index < 4 ? 0 : previous[index - 4];
			const estimate = left + up - corner;
			const [a, b, c] = [left, up, corner].map(value => Math.abs(estimate - value));
			const paeth = a <= b && a <= c ? left : b <= c ? up : corner;
			row[index] += [0, left, up, (left + up) >> 1, paeth][filter];
		}
		for (let index = 0; index < stride; index += 4)
			if (row[index] === 0xff && row[index + 1] === 0xd8 && row[index + 2] === 0x66) return true;
		previous = row;
	}
	return false;
}

describe("mobile branding", () => {
	test("Android launcher icons show the Zaimu cat instead of the Tauri template", () => {
		for (const name of ["ic_launcher", "ic_launcher_round", "ic_launcher_foreground"])
			expect(hasBrandYellow(resolve(res, `mipmap-xxxhdpi/${name}.png`))).toBeTrue();
	});

	test("native launch screen, WebView and first HTML paint are not blank white", () => {
		expect(JSON.parse(read("src-tauri/tauri.conf.json")).app.windows[0].backgroundColor).toBe("#08080b");
		for (const theme of ["values", "values-night"])
			expect(readFileSync(resolve(res, `${theme}/themes.xml`), "utf8")).toContain("@drawable/splash");
		expect(read("index.html")).toMatch(/<div id="root">[\s\S]*id="boot-splash"/);
		expect(read("src-tauri/Info.ios.plist")).toContain("UIUserInterfaceStyle");
	});
});
