import { expect, test } from "bun:test";
import { unquoteDotenv, unquoteValue } from "./dotenv-unquote";

test("removes matching quotes and unescapes double-quoted values", () => {
	expect(unquoteValue('"postgresql://u:p@host:5432/db"')).toBe("postgresql://u:p@host:5432/db");
	expect(unquoteValue("'a b'")).toBe("a b");
	expect(unquoteValue('"line\\nbreak \\"q\\""')).toBe('line\nbreak "q"');
	expect(unquoteValue("'keeps \\n literal'")).toBe("keeps \\n literal");
});

test("an unquoted value ends at an inline comment but keeps a # without a leading space", () => {
	expect(unquoteValue("plain # note")).toBe("plain");
	expect(unquoteValue("pass#word")).toBe("pass#word");
	expect(unquoteValue('"keeps # inside"')).toBe("keeps # inside");
});

test("keeps comments and blank lines, strips export, refuses what it cannot convert", () => {
	expect(unquoteDotenv('# db\nexport A="1"\n\nB=two')).toBe("# db\nA=1\n\nB=two");
	expect(() => unquoteDotenv('KEY="start')).not.toThrow();
	expect(() => unquoteDotenv("not an assignment")).toThrow("unsupported line");
});
