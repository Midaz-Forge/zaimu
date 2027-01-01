import { createInterface } from "node:readline";
import { Writable } from "node:stream";

/** Where the cursor ends up after writing `text` from the first column, wrapping like the terminal does. */
function cursorAfter(text: string, columns: number) {
	let row = 0;
	let column = 0;
	for (const character of text) {
		const width = Bun.stringWidth(character);
		if (column + width > columns) {
			row++;
			column = 0;
		}
		column += width;
	}
	return column >= columns ? { column: 0, row: row + 1 } : { column, row };
}

/** Empty without a terminal, so every question falls back to its default there. `erase` removes the answer from the screen. */
export function ask(question: string, { erase = false } = {}) {
	if (!process.stdin.isTTY) return Promise.resolve("");
	const prompt = `${question} `;
	const columns = () => process.stdout.columns || 80;
	// readline only edits the line: its own drawing leaves copies of text that wraps, which could then not be erased.
	const output = new Writable({ write: (_chunk, _encoding, done) => done() });
	const terminal = createInterface({ input: process.stdin, output, terminal: true });
	let beforeCursor = "";
	let finished = false;
	const redraw = (text: string) => {
		const { row } = cursorAfter(beforeCursor, columns());
		process.stdout.write(`${row ? `\x1b[${row}A` : ""}\r\x1b[J${text}`);
	};
	const draw = () => {
		// Removing the listener does not stop the call for the key being handled.
		if (finished) return;
		// A control character, such as a pasted tab, would move the cursor.
		const visible = (text: string) => prompt + text.replace(/\p{Cc}/gu, " ");
		const text = visible(terminal.line);
		const end = cursorAfter(text, columns());
		const before = visible(terminal.line.slice(0, terminal.cursor));
		const cursor = cursorAfter(before, columns());
		const up = end.row - cursor.row;
		// A full row only wraps when something follows it.
		redraw(
			`${text}${end.column ? "" : "\r\n"}${up ? `\x1b[${up}A` : ""}\r${cursor.column ? `\x1b[${cursor.column}C` : ""}`,
		);
		beforeCursor = before;
	};
	return new Promise<string>(done => {
		const finish = (shown: string) => {
			// Now, because the other lines of a multi-line paste arrive right after the first one.
			finished = true;
			process.stdin.off("keypress", draw);
			redraw(`${prompt}${shown}\n`);
			terminal.close();
		};
		terminal.on("SIGINT", () => {
			finish("");
			process.exit(130);
		});
		terminal.once("line", line => {
			const answer = line.trim();
			finish(erase && answer ? "[hidden]" : answer);
			done(answer);
		});
		process.stdin.on("keypress", draw);
		draw();
	});
}
