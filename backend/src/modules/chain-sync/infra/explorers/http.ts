import { ExplorerError } from "../../domain/explorer";

export type Transport = (url: string, init: RequestInit) => Promise<Response>;

export interface ExplorerHttpOptions {
	fetch?: Transport;
	sleep?: (ms: number) => Promise<void>;
	now?: () => number;
	timeoutMs?: number;
	maxBytes?: number;
}

export interface ExplorerRequest {
	body?: unknown;
	headers?: Record<string, string>;
	/** Minimum time between requests to the host. */
	spacingMs: number;
	/** Answers 404 with null instead of failing. */
	optional?: boolean;
	/** Recognizes a temporary failure reported inside a successful response. */
	busy?: (body: unknown) => boolean;
	/** Recognizes an answer sent with a 5xx status; accepted only when every retry repeats it. */
	settled?: (body: unknown) => boolean;
	/** Wait the answer asks for when the Retry-After header is missing, such as a suspension notice in the body. */
	retryAfterMs?: (text: string) => number | undefined;
}

const unavailableMessage = "Explorador da rede temporariamente indisponível. Tente novamente.";

export type Raw = Record<string, unknown>;

/** The caller may ask for a smaller page. */
export class ResponseTooLarge extends ExplorerError {
	constructor() {
		super("A resposta do explorador da rede excedeu o tamanho permitido", false);
	}
}

/** The host timed out or failed on every attempt, which a smaller page may also avoid. */
export class ExplorerOverloaded extends ExplorerError {
	constructor() {
		super(unavailableMessage, true);
	}
}

export const invalidResponse = () => new ExplorerError("Resposta do explorador da rede inválida", true);

const attempts = 4;

/** Integers beyond 2^53 stay as text, so no amount is ever rounded. */
export function parseLossless(text: string): unknown {
	const reviver = (_key: string, value: unknown, context?: { source?: string }) =>
		typeof value === "number" && !Number.isSafeInteger(value) ? (context?.source ?? value) : value;
	return JSON.parse(text, reviver);
}

/** Single way out to the explorers: timeout, size cap, spacing per host and bounded retries. */
export class ExplorerHttp {
	private readonly slots = new Map<string, number>();
	private readonly transport: Transport;
	private readonly sleep: (ms: number) => Promise<void>;
	readonly now: () => number;

	constructor(private readonly options: ExplorerHttpOptions = {}) {
		this.transport = options.fetch ?? ((url, init) => fetch(url, init));
		this.sleep = options.sleep ?? (ms => Bun.sleep(ms));
		this.now = options.now ?? Date.now;
	}

	async json(url: string, request: ExplorerRequest): Promise<unknown> {
		for (let attempt = 1; ; attempt++) {
			const result = await this.attempt(url, request);
			if ("body" in result) return result.body;
			if (attempt === attempts && result.settled !== undefined) return result.settled;
			if (attempt === attempts)
				throw result.limited ? new ExplorerError(unavailableMessage, true) : new ExplorerOverloaded();
			await this.sleep(Math.max(result.retryAfterMs, 1000 * 2 ** (attempt - 1)));
		}
	}

	private async attempt(
		url: string,
		request: ExplorerRequest,
	): Promise<{ body: unknown } | { limited: boolean; retryAfterMs: number; settled?: unknown }> {
		await this.space(new URL(url).host, request.spacingMs);
		// The caught errors may carry the URL, and with it a key: they are never rethrown or logged.
		let response: Response;
		let text: string;
		try {
			response = await this.transport(url, {
				...(request.body === undefined ? {} : { body: JSON.stringify(request.body), method: "POST" }),
				headers: {
					accept: "application/json",
					...(request.body === undefined ? {} : { "content-type": "application/json" }),
					"user-agent": "zaimu",
					...request.headers,
				},
				redirect: "error",
				signal: AbortSignal.timeout(this.options.timeoutMs ?? 60_000),
			});
			text = await this.read(response);
		} catch (error) {
			if (error instanceof ResponseTooLarge) throw error;
			return { limited: false, retryAfterMs: 0 };
		}
		if (response.status === 429 || response.status >= 500) {
			return {
				limited: response.status === 429,
				retryAfterMs: retryAfter(response, text, request),
				settled: request.settled && settledBody(text, request.settled),
			};
		}
		if (response.status === 404 && request.optional) return { body: null };
		if (response.status === 401 || response.status === 403)
			throw new ExplorerError("O explorador da rede recusou o acesso deste servidor", false);
		if (!response.ok) throw new ExplorerError("O explorador da rede recusou a consulta", false);
		let body: unknown;
		try {
			body = parseLossless(text);
		} catch {
			// Gateways answer overloads with an HTML page and status 200.
			return { limited: false, retryAfterMs: 0 };
		}
		return request.busy?.(body) ? { limited: true, retryAfterMs: 0 } : { body };
	}

	private async space(host: string, spacingMs: number) {
		const now = this.now();
		const slot = Math.max(now, this.slots.get(host) ?? 0);
		this.slots.set(host, slot + spacingMs);
		if (slot > now) await this.sleep(slot - now);
	}

	private async read(response: Response): Promise<string> {
		const decoder = new TextDecoder();
		let size = 0;
		let text = "";
		for await (const chunk of response.body ?? []) {
			size += chunk.byteLength;
			if (size > (this.options.maxBytes ?? 32 * 1024 * 1024)) throw new ResponseTooLarge();
			text += decoder.decode(chunk, { stream: true });
		}
		return text + decoder.decode();
	}
}

function retryAfter(response: Response, text: string, request: ExplorerRequest): number {
	const seconds = Number(response.headers.get("retry-after"));
	const waitMs = seconds > 0 ? seconds * 1000 : (request.retryAfterMs?.(text) ?? 0);
	return Number.isFinite(waitMs) && waitMs > 0 ? Math.min(waitMs, 30_000) : 0;
}

function settledBody(text: string, settled: (body: unknown) => boolean): unknown {
	try {
		const body = parseLossless(text);
		return settled(body) ? body : undefined;
	} catch {
		return undefined;
	}
}

export const isRaw = (value: unknown): value is Raw =>
	typeof value === "object" && value !== null && !Array.isArray(value);

export function raw(value: unknown): Raw {
	if (!isRaw(value)) throw invalidResponse();
	return value;
}

export function rows(value: unknown): Raw[] {
	if (!Array.isArray(value) || !value.every(isRaw)) throw invalidResponse();
	return value;
}

export function text(value: unknown): string {
	if (typeof value !== "string") throw invalidResponse();
	return value;
}

/** Non-negative integer given as a number, decimal text or `0x` hexadecimal. */
export function units(value: unknown): bigint {
	const source = typeof value === "number" ? String(value) : value;
	if (typeof source !== "string" || !/^(\d+|0x[0-9a-f]+)$/i.test(source)) throw invalidResponse();
	return BigInt(source);
}

/** Small non-negative integer, such as a block height. */
export function count(value: unknown): number {
	const result = Number(units(value));
	if (!Number.isSafeInteger(result)) throw invalidResponse();
	return result;
}

export function instant(milliseconds: number): string {
	const date = new Date(milliseconds);
	if (Number.isNaN(date.getTime())) throw invalidResponse();
	return date.toISOString();
}
