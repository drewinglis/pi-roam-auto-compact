// A session's worker: as a run ends, compacts the conversation, or leaves a Durable task that sleeps until the
// conversation has been idle long enough. The task looks at everything again when it wakes, so a setting changed
// meanwhile counts, and it survives a restart of Pi. Durable's own compaction does the work, as `/compact` does, with a
// summary read from the prompt cache where that still holds the conversation (`summary.ts`).

import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	reportError,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	CompactionTask,
	type ContextView,
	type Conversation,
	type ConversationId,
	defineExtension,
	defineTask,
	GenerationTask,
	hook,
	LiveDoc,
	type RunEnd,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	type HeldThing,
	type InterfaceHeld,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { AutoCompactKind, type Settings } from "./contract.ts";
import { autoCompactPlugin } from "./plugin.ts";
import { cachedSummary } from "./summary.ts";

type IdleInput = { readonly until: number };
type IdleState = { phase: "wait" };

export default defineFacet((host) => {
	contribute(host, autoCompactPlugin.id("compactor"), (self) => {
		// The agents' hold on the settings: registering a part is what gives them to the worker.
		let held: HeldThing<typeof AutoCompactKind> | undefined;
		thingHarness(self, AutoCompactKind, (things) => {
			held = things.at(-1);
			return {};
		});
		let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
		thingHarness(self, ModelProvider, (things) => {
			providers = things;
			return {};
		});
		const harness = self.registry(SessionHarness);
		const since = Date.now();
		/** The conversations this plugin is compacting: another compaction keeps Durable's summary. */
		const ours = new Set<ConversationId>();
		const compact = async (conversation: Conversation, context: Context) => {
			ours.add(conversation.id);
			await conversation.compact(undefined, context);
		};

		/** Rule `name`, when it is on for the conversation's model and the context is above its size. */
		const applying = async <Name extends keyof Settings>(
			name: Name,
			conversation: Conversation,
			context: Context,
		): Promise<Settings[Name] | undefined> => {
			const rule = (held && withTicks(held.ref, "use"))?.settings.value[name];
			if (rule?.on !== true) return undefined;
			const { model } = await conversation.agent(context);
			if (model === undefined || (rule.except as readonly string[]).includes(model.modelId)) return undefined;
			return contextSize(await conversation.context(context)) > rule.tokens ? rule : undefined;
		};

		const live = (id: ConversationId, context: Context) => harness.value!.durable.snapshot(LiveDoc, id, context);

		const Idle = defineTask<IdleInput, IdleState, null>({
			name: autoCompactPlugin.id("idle"),
			version: 1,
			initial: () => ({ phase: "wait" }),
			phases: {
				wait: async (task, runtime, context) => {
					if (runtime.now() < task.input.until)
						return runtime.sleepUntil(task.input.until, { phase: "wait" }, context);
					// After a restart the settings arrive a moment after the task wakes.
					const open = (await until(harness, (now) => now !== undefined, context))!;
					await open.ready(context);
					const conversation = (await open.durable.conversation(runtime.conversationId, context))!;
					const now = await live(conversation.id, context);
					// Its own end arms the next wait.
					const busy = now?.run !== undefined || now?.compactions !== undefined;
					if (!busy && (await applying("idle", conversation, context)) !== undefined)
						await compact(conversation, context);
					await runtime.commit(
						() => ({ status: "terminal", outcome: { status: "completed", result: null } }),
						context,
					);
				},
			},
			abort: (_task, runtime, context) =>
				runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
		});

		const ended = async (end: RunEnd, id: ConversationId, now: number, context: Context): Promise<void> => {
			const { durable } = harness.value!;
			const conversation = (await durable.conversation(id, context))!;
			// A subagent's conversation is rarely used again once it answered.
			const record = await conversation.commit((tx) => tx.conversation(id), context);
			if (record?.owner !== undefined) return;
			const { tasks } = await durable.inspect(context);
			for (const { record: task } of tasks)
				if (task.kind === Idle.definition.name && task.conversationId === id)
					await durable.abortTask(task.id, context);
			if (end.kind === "answered" && (await applying("turn", conversation, context)) !== undefined) {
				if ((await live(id, context))?.compactions === undefined) await compact(conversation, context);
				return;
			}
			const idle = await applying("idle", conversation, context);
			if (idle === undefined) return;
			await conversation.commit(
				(tx) =>
					tx.createTask(
						Idle,
						{ until: now + idle.seconds * 1_000 },
						{ ownership: { kind: "conversation" }, conversationId: id, background: true },
					),
				context,
			);
		};

		self.contribute(HarnessPlugins, [
			defineExtension({
				name: autoCompactPlugin.id("compactor"),
				tasks: [Idle],
				hooks: [
					hook(GenerationTask, {
						// Not awaited: the conversation's next run need not wait for it.
						onRunEnd: (end, api) => {
							ended(end, api.conversationId, api.now(), BACKGROUND_CONTEXT).catch((error) => {
								if (harness.value?.closing === false)
									reportError("auto-compact: a finished run was not looked at", error, BACKGROUND_CONTEXT);
							});
						},
					}),
					hook(CompactionTask, {
						beforeCompact: async ({ reason, instructions }, api, context) => {
							if (reason !== "manual" || instructions !== undefined || !ours.delete(api.conversationId))
								return undefined;
							const { durable } = harness.value!;
							const conversation = (await durable.conversation(api.conversationId, context))!;
							const settings = (id: string) =>
								providers.find(({ thing }) => thing === id)?.ref.promptCache.value;
							// None: Durable makes its own.
							const summary = await cachedSummary({ durable, conversation, settings, since }, api, context);
							return summary === undefined ? undefined : { kind: "summary", summary };
						},
					}),
				],
			}),
		]);
	});
});

/**
 * The context's size as the newest answer's usage gives it: 0 before the first answer, and after a compaction until the
 * next one, when there is nothing new to compact.
 */
function contextSize({ head, entries, contributions }: ContextView): number {
	for (let index = entries.length - 1; index >= 0; index--) {
		if (head !== undefined && entries[index]!.id <= head.id) continue;
		for (const message of contributions[index]!.toReversed()) {
			if (message.role !== "assistant") continue;
			const { totalTokens, input, output, cacheRead, cacheWrite } = message.usage;
			const tokens = totalTokens || input + output + cacheRead + cacheWrite;
			if (tokens > 0) return tokens;
		}
	}
	return 0;
}
