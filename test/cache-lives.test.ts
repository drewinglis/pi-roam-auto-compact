// When a conversation is taken to be in the prompt cache, at Opus' prices.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { Api, AssistantMessage, Model } from "@earendil-works/pi-roam/v1/worker";
import { cacheLives } from "../summary.ts";

const MINUTE = 60_000;
const model = {
	id: "opus",
	provider: "01a29b01-c8fb-760c-aa0d-88939c44ff8a",
	api: "anthropic-messages",
	cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
	promptCache: { short: 300, long: 3_600 },
	compat: { forceAdaptiveThinking: true },
} as unknown as Model<Api>;

/** Whether a context of `tokens` answered `minutes` ago is in the cache; the worker started `started` minutes ago. */
function lives(minutes: number, tokens: number, cache = {}, started = 60, answeredBy = "opus"): boolean {
	const now = 1_000 * MINUTE;
	const usage = { input: 0, output: 0, cacheRead: tokens, cacheWrite: 0, totalTokens: tokens };
	// As Pi Roam stores an answer: under the API's provider, not the model provider's id.
	const last = {
		api: "anthropic-messages",
		provider: "anthropic",
		model: answeredBy,
		timestamp: now - minutes * MINUTE,
		usage,
	} as AssistantMessage;
	const settings = { retention: "short", warm: true, reasoning: "high", ...cache } as const;
	return cacheLives(last, model, settings, now - started * MINUTE, now);
}

it("lives for the provider's lifetime", () => {
	assert.equal(lives(4, 60_000), true);
	assert.equal(lives(6, 60_000), false);
	assert.equal(lives(50, 60_000, { retention: "long" }), true);
});

it("lives for half an hour while Pi keeps it warm", () => {
	assert.equal(lives(25, 200_000), true);
	assert.equal(lives(31, 200_000), false);
	assert.equal(lives(25, 200_000, { warm: false }), false);
	assert.equal(lives(25, 200_000, {}, 10), false, "the worker that warmed it is gone");
});

it("does not outlive a switch to another model", () => {
	assert.equal(lives(4, 60_000, {}, 60, "sonnet"), false);
});
