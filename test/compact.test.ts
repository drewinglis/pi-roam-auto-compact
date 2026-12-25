// End to end: a real Pi Roam server, a session's worker with this plugin, and a scripted model, whose usage follows from
// the text it is sent.
import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type ThingId,
	ThingsList,
	until,
	type WithTicks,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { Things } from "@earendil-works/pi-roam/v1/server";
import {
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import {
	CompactionEntry,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-roam/v1/worker";
import type { HeldThing } from "@earendil-works/pi-roam/v1/worker/harness";
import { AutoCompactKind, type Settings } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** About 28,000 tokens: Durable keeps the newest 20,000 as they are, so two of these leave something to compact. */
const LONG = "word ".repeat(20_000);

let t: TestServer;
let h: TestHarness;
let folder: string;
let owner: PagePerson;
let pi: WorkspaceId;

beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "pi-roam-auto-compact-"));
	// A copy of the plugin alone: a server takes the Pi Roam in this repository's `node_modules` for plugins inside it.
	const plugin = join(folder, "plugin");
	for (const file of await readdir(ROOT))
		if (file === "plugin.json" || /\.tsx?$/.test(file)) await cp(join(ROOT, file), join(plugin, file));
	t = await testServer({ plugins: [plugin, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	h = await testHarness(t, { plugins: [plugin] }, context);
	h.respond(Array.from({ length: 20 }, () => fauxAssistantMessage([fauxText("Fine.")])));
});

afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
		await rm(folder, { recursive: true, force: true });
	}
});

type Configure = Parameters<Edit["configure"]>[0];
type Edit = WithTicks<typeof AutoCompactKind.contract, ["edit"]>;

/** Runs `use` with the settings as the owner's page has them. */
async function asOwner(use: (edit: Edit, ctx: typeof context) => Promise<unknown>): Promise<ThingId> {
	const client = await t.client(owner, context);
	return client.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: pi, kind: AutoCompactKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the settings", ctx))).rows;
		const thing = idOf(AutoCompactKind, row!)!;
		await use(withTicks(await ctx.get(AutoCompactKind.contract, { workspace: pi, thing }), "edit")!, ctx);
		return thing;
	}, context);
}

/** Waits until the session's worker has the settings as `done` wants them. */
async function arrived(thing: ThingId, done: (now: Settings) => boolean): Promise<void> {
	// Cast: `h.held` types no kind.
	const { ref } = (await h.held(thing, () => true, within("the settings held", context))) as unknown as HeldThing<
		typeof AutoCompactKind
	>;
	await until(withTicks(ref, "use")!.settings, done, within("the change held", context));
}

async function configure(change: Configure): Promise<void> {
	const thing = await asOwner((edit, ctx) => edit.configure(change, ctx));
	await arrived(thing, (now) =>
		(["turn", "idle"] as const).every((rule) =>
			Object.entries(change[rule] ?? {}).every(([field, value]) => now[rule][field as "on"] === value),
		),
	);
}

async function setTurnFor(model: string, turn: boolean): Promise<void> {
	const id = model as ModelId;
	const thing = await asOwner((edit, ctx) => edit.setModel({ model: id, turn, idle: true }, ctx));
	await arrived(thing, (now) => now.turn.except.includes(id) !== turn);
}

/** How many compactions the main conversation has had. */
async function compactions(): Promise<number> {
	const { durable } = await h.harness(context);
	const main = (await durable.conversation(ROOT_CONVERSATION_ID, context))!;
	const { items } = await main.entries({}, 100, undefined, context);
	return items.filter(({ kind }) => kind === CompactionEntry.kind).length;
}

async function compacted(count: number, ms = 10_000): Promise<void> {
	const end = Date.now() + ms;
	while ((await compactions()) !== count) {
		assert.ok(Date.now() < end, `${await compactions()} compactions, errors ${JSON.stringify(h.errors)}`);
		await sleep(50);
	}
}

const ask = async (text: string) => assert.equal((await h.ask(text, context)).status, "done");

it("compacts nothing until a rule is on", async () => {
	await ask(LONG);
	await ask(LONG);
	await sleep(1_000);
	assert.equal(await compactions(), 0);
	assert.deepEqual(h.errors, []);
});

it("compacts after the turn that takes the context above the size, and not again while it is small", async () => {
	await configure({ turn: { on: true, tokens: 45_000 } });
	await ask(LONG);
	await sleep(1_000);
	assert.equal(await compactions(), 0, "compacted below the size");
	await ask(LONG);
	await compacted(1);
	await ask("And now?");
	await sleep(1_000);
	assert.equal(await compactions(), 1);
	assert.deepEqual(h.errors, []);
});

it("leaves out a model switched off", async () => {
	await configure({ turn: { on: true, tokens: 45_000 } });
	await setTurnFor("faux-1", false);
	await ask(LONG);
	await ask(LONG);
	await sleep(1_000);
	assert.equal(await compactions(), 0);
	await setTurnFor("faux-1", true);
	await ask("Go on.");
	await compacted(1);
});

it("compacts an idle session, its wait starting over with each turn", async () => {
	await configure({ idle: { on: true, tokens: 45_000, seconds: 4 } });
	await ask(LONG);
	await ask(LONG);
	await sleep(2_500);
	await ask("Still here.");
	const { durable } = await h.harness(context);
	await sleep(500);
	const waiting = (await durable.inspect(context)).tasks.filter(({ record }) =>
		record.kind.endsWith("auto-compact.idle"),
	);
	assert.equal(waiting.length, 1);
	await sleep(2_000);
	assert.equal(await compactions(), 0, "the wait did not start over");
	await compacted(1);
	assert.deepEqual(h.errors, []);
});

it("compacts after the wait across a restart", async () => {
	await configure({ idle: { on: true, tokens: 45_000, seconds: 3 } });
	await ask(LONG);
	await ask(LONG);
	await sleep(500);
	await h.restart(context);
	await compacted(1);
	assert.deepEqual(h.errors, []);
});

it("does not compact once the rule was turned off during the wait", async () => {
	await configure({ idle: { on: true, tokens: 45_000, seconds: 2 } });
	await ask(LONG);
	await ask(LONG);
	await configure({ idle: { on: false } });
	await sleep(3_000);
	assert.equal(await compactions(), 0);
	assert.deepEqual(h.errors, []);
});

/** Scripts the model, which caches prompts for `ttl` seconds; what each request held. */
function caching(ttl: number): { texts: string[]; cached: () => Promise<number> } {
	const texts: string[] = [];
	h.respond(
		Array.from({ length: 20 }, () => (request, _options, _state, model) => {
			// The harness's own model: its definition can't be given to `testHarness`.
			Object.assign(model, { promptCache: { short: ttl } });
			const last = request.messages.at(-1)!;
			texts.push(JSON.stringify(last.content));
			return fauxAssistantMessage([
				fauxText(texts.at(-1)!.includes("Summarize our conversation") ? "OUR SUMMARY" : "Fine."),
			]);
		}),
	);
	return {
		texts,
		cached: async () => {
			const { models } = await (await h.harness(context)).durable.usage(context);
			return Object.values(models).reduce((sum, { cacheRead }) => sum + cacheRead, 0);
		},
	};
}

/** The text the newest compaction left. */
async function summary(): Promise<string> {
	const { durable } = await h.harness(context);
	const main = (await durable.conversation(ROOT_CONVERSATION_ID, context))!;
	const { items } = await main.entries({}, 100, undefined, context);
	return JSON.stringify(items.find(({ kind }) => kind === CompactionEntry.kind)!.model);
}

it("reads the summary from the prompt cache while the conversation is in it", async () => {
	const model = caching(300);
	await configure({ idle: { on: true, tokens: 45_000, seconds: 1 } });
	await ask(LONG);
	await ask(LONG);
	const before = await model.cached();
	await compacted(1);
	assert.match(await summary(), /OUR SUMMARY/);
	assert.match(model.texts.at(-1)!, /Summarize our conversation/);
	// Both long messages came from the cache.
	assert.ok((await model.cached()) - before > 45_000, `${(await model.cached()) - before} tokens cached`);
	assert.deepEqual(h.errors, []);
});

it("leaves the summary to Durable once the cache has expired", async () => {
	const model = caching(1);
	await configure({ idle: { on: true, tokens: 45_000, seconds: 3 } });
	await ask(LONG);
	await ask(LONG);
	await compacted(1);
	assert.doesNotMatch(await summary(), /OUR SUMMARY/);
	assert.match(model.texts.at(-1)!, /<conversation>/);
	assert.deepEqual(h.errors, []);
});

it("leaves the summary to Durable when the model calls a tool instead", async () => {
	await configure({ turn: { on: true, tokens: 45_000 } });
	let asked = 0;
	h.respond(
		Array.from({ length: 20 }, () => (request, _options, _state, model) => {
			Object.assign(model, { promptCache: { short: 300 } });
			if (!JSON.stringify(request.messages.at(-1)).includes("Summarize our conversation"))
				return fauxAssistantMessage([fauxText("Fine.")]);
			asked++;
			return fauxAssistantMessage([fauxToolCall("codemode", { code: "return 1" })], { stopReason: "toolUse" });
		}),
	);
	await ask(LONG);
	await ask(LONG);
	await compacted(1);
	assert.equal(asked, 1);
	assert.match(await summary(), /Fine\./);
	assert.deepEqual(h.errors, []);
});
