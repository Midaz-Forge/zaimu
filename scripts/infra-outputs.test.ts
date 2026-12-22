import { expect, test } from "bun:test";
import { outputsToEnv, parseDotenv } from "./infra-outputs";

const outputs = {
	consume_policy_arn: { value: "arn:aws:iam::1:policy/zaimu-staging-consume" },
	function_url: { value: "https://abc.lambda-url.us-east-2.on.aws/" },
	queue_url: { value: "https://sqs.us-east-2.amazonaws.com/1/zaimu-staging" },
};

test("maps tofu outputs to the env file", () => {
	expect(outputsToEnv(outputs)).toBe(
		"WEBHOOK_URL=https://abc.lambda-url.us-east-2.on.aws/webhooks/polp\n" +
			"WEBHOOK_QUEUE_URL=https://sqs.us-east-2.amazonaws.com/1/zaimu-staging\n" +
			"CONSUME_POLICY_ARN=arn:aws:iam::1:policy/zaimu-staging-consume\n",
	);
});

test("names every missing output", () => {
	expect(() => outputsToEnv({ function_url: outputs.function_url })).toThrow(
		"queue_url, consume_policy_arn",
	);
});

test("parses the bootstrap credentials file", () => {
	expect(parseDotenv('R2_ACCESS_KEY_ID=a\nR2_SECRET_ACCESS_KEY="b"\n')).toEqual({
		R2_ACCESS_KEY_ID: "a",
		R2_SECRET_ACCESS_KEY: "b",
	});
});
