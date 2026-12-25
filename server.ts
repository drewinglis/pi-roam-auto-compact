// The server's side: the settings, stored and changed.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { AutoCompactKind, FIRST, Settings } from "./contract.ts";
import { autoCompactPlugin } from "./plugin.ts";

const Stored = autoCompactPlugin.thingValue(AutoCompactKind, "stored", { version: 1, schema: Settings, empty: FIRST });

export default defineFacet((host) => {
	thingServer(host, AutoCompactKind, {
		values: [Stored],
		implement: ({ thing, self }) => {
			const stored = Stored.at(self, thing);
			return {
				settings: () => stored.value,
				configure: async ({ turn, idle }, ctx) => {
					await stored.update((now) => ({ turn: { ...now.turn, ...turn }, idle: { ...now.idle, ...idle } }), ctx);
					return null;
				},
				setModel: async ({ model, ...on }, ctx) => {
					await stored.update((now) => {
						for (const rule of ["turn", "idle"] as const) {
							const others = now[rule].except.filter((each) => each !== model);
							now[rule].except = on[rule] ? others : [...others, model];
						}
						return now;
					}, ctx);
					return null;
				},
			};
		},
		making: async ({ thing }, ctx) => {
			await Stored.start(thing, FIRST, ctx);
		},
	});
});
