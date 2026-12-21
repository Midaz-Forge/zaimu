import { describe, expect, test } from "bun:test";
import { addRecipient, AGE_RECIPIENT, listRules } from "./sops-add";

const personal = "age1q33cpf8wj8l5guc76qwagpn7r828w5nd27hmw9s2t9ehzg2kzdkqxuvlvk";
const staging = "age1cy2q0mzj5dc0exzyfcneu8ura3f3lgwg9y0j2zt0sn42xmawmexsyjhqh5";
const person = "age15xv9r3kt0hm93j46klesu08mq3m0cwa9htz6z6gz6rq328c5ju7qlafy50";

const config = `# header comment
creation_rules:
  # dev
  - path_regex: ^(backend|frontend)/dev\\.enc\\.env$
    age: ${personal}
  - path_regex: ^\\.github/secrets/staging\\.enc\\.yaml$
    age: >-
      ${personal},
      ${staging}

  - path_regex: ^infra/kubernetes/overlays/prod/secret\\.enc\\.yaml$
    encrypted_suffix: Templates
    age: >-
      ${personal}
`;

describe("addRecipient", () => {
	test("accepts X25519 recipients and rejects anything else", () => {
		expect(AGE_RECIPIENT.test(person)).toBe(true);
		expect(AGE_RECIPIENT.test("age1pq1abc")).toBe(false);
		expect(AGE_RECIPIENT.test("AGE-SECRET-KEY-1QQQQ")).toBe(false);
		expect(() => addRecipient(config, "nope", ["dev"])).toThrow("not an age X25519 public key");
	});

	test("turns a single-key rule into a folded block and keeps comments", () => {
		const { changed, text } = addRecipient(config, person, ["dev"]);
		expect(changed.map(rule => rule.display)).toEqual(["(backend|frontend)/dev.enc.env"]);
		expect(text).toContain(
			`    age: >-\n      ${personal},\n      ${person}\n  - path_regex: ^\\.github`,
		);
		expect(text.startsWith("# header comment\ncreation_rules:\n  # dev\n")).toBe(true);
	});

	test("appends to an existing block without touching the rest", () => {
		const { text } = addRecipient(config, person, ["staging"]);
		expect(text).toContain(`      ${personal},\n      ${staging},\n      ${person}\n\n  - path_regex`);
		expect(text).toContain(`    age: ${personal}\n`);
	});

	test("edits the last rule and several rules at once", () => {
		const { changed, text } = addRecipient(config, person, ["prod", "staging"]);
		expect(changed.map(rule => rule.display)).toEqual([
			".github/secrets/staging.enc.yaml",
			"infra/kubernetes/overlays/prod/secret.enc.yaml",
		]);
		expect(text.endsWith(`      ${personal},\n      ${person}\n`)).toBe(true);
	});

	test("is idempotent", () => {
		const first = addRecipient(config, person, ["all"]);
		const second = addRecipient(first.text, person, ["all"]);
		expect(second.changed).toEqual([]);
		expect(second.present).toHaveLength(3);
		expect(second.text).toBe(first.text);
	});

	test("re-parses its own output", () => {
		const { text } = addRecipient(config, person, ["all"]);
		expect(listRules(text)).toHaveLength(3);
	});

	test("requires an explicit, known selector", () => {
		expect(() => addRecipient(config, person, [])).toThrow("--to");
		expect(() => addRecipient(config, person, ["nothing"])).toThrow('no rule matches "nothing"');
	});
});
