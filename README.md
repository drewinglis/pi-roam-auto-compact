# Auto compaction

A Pi Roam plugin (`drewinglis.auto-compact`) that compacts a session's context before it gets large, as Claude Code does:
older messages are replaced with a summary, and the newest ones are kept as they are.

## Settings

**Global Settings → Auto compaction**. Both are off until you turn them on.

- **Compact after a turn**: as soon as the agent has answered, when the context is above the size you pick.
- **Compact idle sessions**: once a session has been idle for the time you pick, when its context is above a size of its
  own. The wait starts over with each turn, and survives a restart of Pi.
- **Models**: for each model, whether both apply, one of them, or neither. A model added later starts with both.

Editors of Global can change them; they apply to every session. Pi Roam doesn't group models into families, so the
switches are per model. A model that two providers offer has one switch.

## Limits

- **Pi Roam's own compaction near a model's limit stays on**, also for a model switched off here. It compacts during long
  turns too, which this plugin never does.
- **The newest 20,000 or so tokens are never summarized.** Together with the system prompt and tools, that is the least a
  compacted session holds, so a size near it compacts often for little.
- **A changed wait counts from a session's next turn.** Turning the rule or a model off, or changing the size, counts for
  a wait under way too.
- **A session that was idle before the rule was turned on** is not compacted until it has had another turn.
- **A waiting session's worker keeps running** until the wait is over, instead of stopping after a few minutes: long waits
  cost memory.
- **Subagents are left alone**: once they have answered, they are rarely asked again.
- **Each compaction costs a request**: its summary is written by the session's model and does not use the prompt cache.

## Install

```sh
pi-roam plugin install git:github.com/drewinglis/pi-roam-auto-compact
```

## How it works

The settings are one thing in Global, which every session's agents may read. When a run ends (Durable's `onRunEnd`), the
worker reads the context's size from the last answer's usage and starts Durable's manual compaction, as `/compact` does.
For the idle rule it leaves a background task that sleeps, then checks everything again before it compacts.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

`npm test` starts a real Pi Roam server with a scripted model, `npm run test:page` draws the settings in jsdom.

On NixOS, npm's Biome binary doesn't run: set `BIOME_BINARY` to Biome's static `musl` build.

## License

[MIT](LICENSE)
