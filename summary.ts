// A compaction's summary read from the prompt cache. Durable's own sends the conversation as new text, so it pays for
// all of it. While the conversation's cache entry lives, this repeats the last request instead, as Pi's cache warming
// does, and asks for the summary after it: only that question and the answer are new to the provider.

import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type Api,
	type AssistantMessage,
	CACHE_WARMING_MAX_IDLE_AGE_MS,
	type Conversation,
	evaluateCacheWarming,
	getPromptCacheTtlMs,
	type Harness,
	type HookApi,
	isCacheWarmingReplayable,
	type Message,
	type Model,
	ProviderDoc,
	recordUsage,
} from "@earendil-works/pi-roam/v1/worker";

/** A model provider's prompt cache settings, as Pi Roam's requests follow them. */
export type CacheSettings = { readonly retention: "short" | "long"; readonly warm: boolean };

const REQUEST = `Summarize our conversation so far. Your summary replaces the older messages, and another LLM uses it to continue the work, so keep what it needs. The newest messages are kept as they are: cover them briefly. If the conversation starts with an earlier summary, fold it in.

Do NOT continue the work, answer earlier questions or call any tool. Answer ONLY with the summary, in this format:

## Goal
[What the user wants to accomplish]

## Constraints & Preferences
- [What the user asked for or ruled out]

## Progress
[What is done, in progress and blocked]

## Key Decisions
- **[Decision]**: [Why]

## Next Steps
1. [What should happen next, in order]

## Critical Context
- [Facts, data and references needed to continue]

Keep each section concise. Preserve exact file paths, function names, commands and error messages.`;

/** The summary of `conversation`; `undefined` when its cache entry has likely expired or no summary came back. */
export async function cachedSummary(
	{
		durable,
		conversation,
		settings,
		since,
	}: {
		readonly durable: Harness;
		readonly conversation: Conversation;
		readonly settings: (provider: string) => CacheSettings | undefined;
		/** When this worker started: a cache entry is kept warm only by the worker that wrote it. */
		readonly since: number;
	},
	api: HookApi,
	context: Context,
): Promise<string | undefined> {
	const { model: ref, thinkingLevel } = await api.agent(context);
	const model = ref && api.models.getModel(ref.provider, ref.modelId);
	const cache = ref && settings(ref.provider);
	if (model === undefined || cache === undefined) return undefined;
	const { messages } = await conversation.context(context);
	const last = messages.at(-1);
	// Anything after the answer is a request under way, whose tool calls may lack their results.
	if (last?.role !== "assistant" || last.stopReason !== "stop") return undefined;
	const reasoning = thinkingLevel === "off" ? {} : { reasoning: thinkingLevel };
	if (!cacheLives(last, model, { ...cache, ...reasoning }, since, api.now())) return undefined;
	const sessionId = (await api.snapshot(ProviderDoc, conversation.id, context))?.sessionId;
	const question: Message = { role: "user", content: [{ type: "text", text: REQUEST }], timestamp: api.now() };
	const answer = await api.models.completeSimple(
		model,
		{ messages: [...messages, question] },
		{
			...reasoning,
			...(sessionId === undefined ? {} : { sessionId }),
			...(context.abortSignal === undefined ? {} : { signal: context.abortSignal }),
			// The provider's own thread state stays the conversation's.
			disableContinuation: true,
		},
	);
	await durable.commit(
		(tx) => recordUsage(tx, conversation.id, "models", `${answer.provider}/${answer.model}`, answer.usage),
		context,
	);
	if (answer.stopReason !== "stop") return undefined;
	const text = answer.content
		.flatMap((part) => (part.type === "text" ? [part.text] : []))
		.join("\n")
		.trim();
	return text === "" ? undefined : text;
}

/**
 * Whether the cache entry of `last`'s request is likely still there at `now`: within its lifetime, or kept warm by Pi,
 * which does so for half an hour where it pays off. A wrong yes costs a cache write of the whole context.
 */
export function cacheLives(
	last: AssistantMessage,
	model: Model<Api>,
	{ retention, warm, reasoning }: CacheSettings & { readonly reasoning?: Exclude<HookThinking, "off"> },
	since: number,
	now: number,
): boolean {
	// Not by `provider`: an answer names the API's provider (`anthropic`), a session's model the model provider's id.
	if (last.api !== model.api || last.model !== model.id) return false;
	const ttl = getPromptCacheTtlMs(model, { cacheRetention: retention });
	if (ttl === undefined) return false;
	const age = now - last.timestamp;
	if (age < ttl) return true;
	const { input, cacheRead, cacheWrite } = last.usage;
	return (
		warm &&
		last.timestamp > since &&
		age < CACHE_WARMING_MAX_IDLE_AGE_MS &&
		isCacheWarmingReplayable(model, reasoning === undefined ? {} : { reasoning }) &&
		evaluateCacheWarming(model, input + cacheRead + cacheWrite, "idle").action === "warm"
	);
}

type HookThinking = Awaited<ReturnType<HookApi["agent"]>>["thinkingLevel"];
