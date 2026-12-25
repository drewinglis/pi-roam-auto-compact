// The Settings part on page stand-ins: what each control writes, and what a reader sees.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { AutoCompactKind, FIRST, type Settings } from "../contract.ts";
import { ModelRow } from "../settings.tsx";
import web from "../web.tsx";

const pi = ids.workspace("pi");
const thing = ids.thing("a1", AutoCompactKind);

function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let settings: ReturnType<typeof standInValue<Settings>>;
let writes: unknown[];

beforeEach(async () => {
	settings = standInValue<Settings>(FIRST);
	writes = [];
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Pi",
				things: [{ thing, kind: AutoCompactKind.name, name: "Auto compaction", ticks: ["read", "edit"] }],
			},
			serve: [
				standIn(AutoCompactKind, ({ self }) => ({
					settings: () => settings.watch(self),
					configure: async (change) => {
						writes.push(change);
						return null;
					},
					setModel: async (change) => {
						writes.push(change);
						return null;
					},
				})),
				// No model providers: the models' rows have their own test.
				{
					serve: (host) =>
						host.serve(
							SessionModels,
							(_params, _principal, _admitted, self) =>
								({
									providers: standInValue([]).watch(self),
									listed: standInValue({ rows: [], more: false }).watch(self),
									complete: standInValue(true).watch(self),
								}) as never,
							{ admit: () => constant(allow({ granted: [] })) },
						),
				},
			],
			builtIns: ["things"],
			facets: [{ name: "drewinglis.auto-compact", facet: web }],
			address: `/w/${pi}/t/${thing}/settings`,
		},
		context,
	);
	page.render(<Page />);
});
afterEach(() => page.close(context));

it("writes the switch pressed, and only that", async () => {
	await page.user.click(await page.screen.findByRole("switch", { name: /Compact after a turn/ }));
	await waitFor(() => assert.deepEqual(writes, [{ turn: { on: true } }]));
	await page.user.click(page.screen.getByRole("switch", { name: /Compact idle sessions/ }));
	await waitFor(() => assert.deepEqual(writes[1], { idle: { on: true } }));
	assert.deepEqual(page.errors, []);
});

it("says which rules apply to a model", async () => {
	const picked: unknown[] = [];
	page.render(
		<ul>
			<ModelRow idle name="Opus" onPick={(rules) => picked.push(rules)} turn />
		</ul>,
	);
	for (const [name, rules] of [
		["When idle", { turn: false, idle: true }],
		["After a turn", { turn: true, idle: false }],
		["Off", { turn: false, idle: false }],
	] as const) {
		await page.user.click(await page.screen.findByRole("combobox", { name: /Opus/ }));
		await page.user.click(await page.screen.findByRole("option", { name }));
		await waitFor(() => assert.deepEqual(picked.at(-1), rules));
	}
});

it("shows a reader the settings without controls to change them", async () => {
	page.behavior.setTicks(thing, ["read"]);
	const toggle = await page.screen.findByRole("switch", { name: /Compact after a turn/ });
	await waitFor(() => assert.ok(toggle.hasAttribute("data-disabled") || toggle.ariaDisabled === "true"));
	assert.ok(page.screen.queryByRole("combobox") === null);
});
