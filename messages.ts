// The plugin's texts people read.

import { autoCompactPlugin } from "./plugin.ts";

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

export const messages = autoCompactPlugin.messages({
	en: {
		title: "Auto compaction",
		tickRead: "See the settings",
		tickUse: "Follow the settings",
		tickEdit: "Change the settings",
		note: "Replaces older messages with a summary to keep the context small. Pi Roam still compacts near a model's limit, whatever is set here.",
		turn: "After a turn",
		turnSwitch: "Compact after a turn",
		turnLine: "As soon as the agent has answered.",
		idle: "When idle",
		idleSwitch: "Compact idle sessions",
		idleLine:
			"As soon as a session has been idle this long, without waiting for your next message. Up to 25 minutes, a large context is usually still cached, which makes the summary cheaper.",
		wait: "Idle for",
		above: "When the context is above",
		models: "Models",
		modelsNote: "Where the settings above apply. A new model starts with both.",
		both: "Both",
		off: "Off",
		tokens: (n: number) => (n % 1_000 === 0 ? `${n / 1_000}k tokens` : `${n} tokens`),
		duration: (seconds: number) =>
			seconds % 3_600 === 0
				? plural(seconds / 3_600, "hour")
				: seconds % 60 === 0
					? plural(seconds / 60, "minute")
					: plural(seconds, "second"),
	},
});
