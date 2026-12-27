import { setTimeout as sleep } from "node:timers/promises";
import {
	DeleteMessageBatchCommand,
	type Message,
	ReceiveMessageCommand,
	SQSClient,
} from "@aws-sdk/client-sqs";
import type { WebhookHandler } from "../domain/WebhookHandler";
import { parseWebhookQueueMessage } from "../domain/WebhookQueueMessage";

export interface WebhookQueueClient {
	delete(ids: { id: string; receipt: string }[]): Promise<void>;
	/** `signal` ends the long poll early. */
	receive(signal: AbortSignal): Promise<Message[]>;
}

export const sqsWebhookQueue = (queueUrl: string, client = new SQSClient({})): WebhookQueueClient => ({
	async delete(ids) {
		if (!ids.length) return;
		await client.send(
			new DeleteMessageBatchCommand({
				Entries: ids.map(({ id, receipt }) => ({ Id: id, ReceiptHandle: receipt })),
				QueueUrl: queueUrl,
			}),
		);
	},
	async receive(signal) {
		const result = await client.send(
			new ReceiveMessageCommand({ MaxNumberOfMessages: 10, QueueUrl: queueUrl, WaitTimeSeconds: 20 }),
			{ abortSignal: signal },
		);
		return result.Messages ?? [];
	},
});

/**
 * Drains the edge queue into the same `WebhookHandler`s the API route uses. A message is deleted only after its
 * handler succeeded (or it can never succeed: malformed, unknown source, bad signature); anything else stays in
 * the queue and returns after the visibility timeout, and the queue's redrive policy moves it to the DLQ.
 */
export class WebhookQueueConsumer {
	private readonly stopping = new AbortController();
	private loop?: Promise<void>;
	constructor(
		private readonly queue: WebhookQueueClient,
		private readonly handlers: Readonly<Record<string, WebhookHandler>>,
		private readonly onError: (error: unknown) => void = error =>
			console.error("Webhook queue consumer failed", error),
		private readonly pause = (ms: number, signal: AbortSignal): Promise<unknown> =>
			sleep(ms, undefined, { signal }).catch(() => undefined),
	) {}

	/** Handles one received batch; returns how many messages were removed from the queue. */
	async drain(messages: Message[]) {
		const done = await Promise.all(messages.map(message => this.process(message)));
		const settled = messages.flatMap((message, index) =>
			done[index] && message.MessageId && message.ReceiptHandle
				? [{ id: message.MessageId, receipt: message.ReceiptHandle }]
				: [],
		);
		await this.queue.delete(settled);
		return settled.length;
	}

	private async process(message: Message) {
		const parsed = parseWebhookQueueMessage(message.Body ?? "");
		if (!parsed) return true;
		const handler = Object.hasOwn(this.handlers, parsed.source) ? this.handlers[parsed.source] : null;
		if (!handler?.enabled()) return true;
		// The Lambda already verified; checking again keeps the queue from becoming an unauthenticated entry point.
		if (!handler.verify(parsed.body, new Headers(parsed.headers))) return true;
		try {
			await handler.handle(parsed.body);
			return true;
		} catch (error) {
			this.onError(error);
			return false;
		}
	}

	run() {
		this.loop ??= this.poll();
		return this.loop;
	}
	/** @otel-ignore The loop's lifetime is not an operation. */
	private async poll() {
		const { signal } = this.stopping;
		while (!signal.aborted) {
			try {
				await this.drain(await this.queue.receive(signal));
			} catch (error) {
				if (signal.aborted) return;
				this.onError(error);
				await this.pause(5_000, signal);
			}
		}
	}
	/** Ends the long poll and resolves once the batch in progress is handled and deleted. */
	async stop() {
		this.stopping.abort();
		await this.loop;
	}
}
