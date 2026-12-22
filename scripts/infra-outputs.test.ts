import { expect, test } from "bun:test";
import { outputsToEnv, parseDotenv } from "./infra-outputs";

const outputs = {
	queue_url: { value: "https://sqs.us-east-2.amazonaws.com/1/zaimu-staging" },
	region: { value: "us-east-2" },
	webhook_url: { value: "https://staging-webhook.zaimu.me" },
	worker_access_key_id: { value: "AKIAEXAMPLE" },
	worker_secret_access_key: { sensitive: true, value: "secret" },
};

test("maps tofu outputs to the env file", () => {
	expect(outputsToEnv(outputs)).toBe(
		"WEBHOOK_URL=https://staging-webhook.zaimu.me\n" +
			"WEBHOOK_URL_POLP=https://staging-webhook.zaimu.me/polp\n" +
			"WEBHOOK_QUEUE_URL=https://sqs.us-east-2.amazonaws.com/1/zaimu-staging\n" +
			"AWS_ACCESS_KEY_ID=AKIAEXAMPLE\n" +
			"AWS_SECRET_ACCESS_KEY=secret\n" +
			"AWS_REGION=us-east-2\n",
	);
});

test("names every missing output", () => {
	expect(() => outputsToEnv({ webhook_url: outputs.webhook_url })).toThrow(
		"queue_url, worker_access_key_id, worker_secret_access_key, region",
	);
});

test("parses the bootstrap credentials file", () => {
	expect(parseDotenv('R2_ACCESS_KEY_ID=a\nR2_SECRET_ACCESS_KEY="b"\n')).toEqual({
		R2_ACCESS_KEY_ID: "a",
		R2_SECRET_ACCESS_KEY: "b",
	});
});
