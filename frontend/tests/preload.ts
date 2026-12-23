/**
 * `bun test` runs the sources without Vite, so this supplies the two things Vite would: asset URL imports and
 * the public web URL (which the app otherwise reads from `window.location`).
 */
import { plugin } from "bun";

process.env.VITE_PUBLIC_WEB_URL ||= "http://localhost:5173";

plugin({
	name: "vite-asset-urls",
	setup(build) {
		const worker = "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
		build.module(worker, () => ({ exports: { default: worker }, loader: "object" }));
	},
});
