// The auto compaction kind: its one thing, in Global, holds the settings every session's worker reads. People change
// them; agents only read them.

import { arr, bool, editor, int, method, obj, opt, type Static, viewer } from "@earendil-works/pi-roam/v1";
import { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { autoCompactPlugin } from "./plugin.ts";

const Tokens = int({ min: 1_000, max: 100_000_000 });
const Seconds = int({ min: 1, max: 7 * 24 * 3_600 });

/**
 * When to compact. Each rule applies while it is `on` and the context holds more than `tokens`, for every model but
 * those in `except`: `turn` as a turn ends, `idle` once `seconds` passed since. Models are named by their id alone, so
 * one offered by two model providers has one switch.
 */
export const Settings = obj({
	turn: obj({ on: bool(), tokens: Tokens, except: arr(ModelId) }),
	idle: obj({ on: bool(), tokens: Tokens, seconds: Seconds, except: arr(ModelId) }),
});

/** When to compact (see `Settings`). */
export type Settings = Static<typeof Settings>;

/** What applies until someone changes it: nothing is compacted. */
export const FIRST: Settings = {
	turn: { on: false, tokens: 500_000, except: [] },
	idle: { on: false, tokens: 200_000, seconds: 25 * 60, except: [] },
};

export const AutoCompactKind = autoCompactPlugin.thing("settings", {
	version: 1,
	state: { settings: Settings },
	methods: {
		/** Changes the fields given, the others kept. */
		configure: method(
			obj({
				turn: opt(obj({ on: opt(bool()), tokens: opt(Tokens) })),
				idle: opt(obj({ on: opt(bool()), tokens: opt(Tokens), seconds: opt(Seconds) })),
			}),
		),
		/** Says which rules apply to one model. */
		setModel: method(obj({ model: ModelId, turn: bool(), idle: bool() })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["settings"], atLeast: viewer },
		use: { label: messages.message("tickUse"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["read", "configure", "setModel"],
			atLeast: editor,
		},
	},
	seed: { name: "Auto compaction", input: {} },
});
