// The Settings part: the two rules, then which of them apply to each model.

import { Stack } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import type { AutoCompactKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** What the part reads: its registration's `read` (`web.tsx`). */
export const SETTINGS_READ = ["settings"] as const;

const TOKENS = [50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750].map((k) => k * 1_000);
const WAITS = [1, 4, 10, 15, 20, 25, 30, 45, 60, 120, 240, 480, 1_440].map((minutes) => minutes * 60);

export function AutoCompactSettings({
	workspace,
	held,
	readOnly,
}: ThingSettingsProps<typeof AutoCompactKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { turn, idle } = held.data.settings;
	// Each write changes its own field only, so one need not wait for the last (`overlap`).
	const action = useAction(held);
	const models = useSessionModels(workspace, "new");
	const edit = readOnly ? undefined : held.can.edit;
	const configure =
		edit === undefined
			? undefined
			: (change: Parameters<typeof edit.configure>[0]) => action.overlap((ctx) => edit.configure(change, ctx));
	// By id: a model two providers offer has one switch.
	const offered = new Map(
		models.kind === "ready" ? models.rows.flatMap((row) => row.models.map(({ model, name }) => [model, name])) : [],
	);
	return (
		<Stack aria-busy={action.pending} gap="xxSmall">
			<RowNote>{t("note")}</RowNote>
			<RowHeading>{t("turn")}</RowHeading>
			<RowList>
				<SwitchRow
					checked={turn.on}
					description={t("turnLine")}
					label={t("turnSwitch")}
					onChange={configure && ((on) => configure({ turn: { on } }))}
				/>
				<NumberRow
					format={(tokens) => t("tokens", tokens)}
					label={t("above")}
					onPick={configure && ((tokens) => configure({ turn: { tokens } }))}
					presets={TOKENS}
					value={turn.tokens}
				/>
			</RowList>
			<RowHeading>{t("idle")}</RowHeading>
			<RowList>
				<SwitchRow
					checked={idle.on}
					description={t("idleLine")}
					label={t("idleSwitch")}
					onChange={configure && ((on) => configure({ idle: { on } }))}
				/>
				<NumberRow
					format={(seconds) => t("duration", seconds)}
					label={t("wait")}
					onPick={configure && ((seconds) => configure({ idle: { seconds } }))}
					presets={WAITS}
					value={idle.seconds}
				/>
				<NumberRow
					format={(tokens) => t("tokens", tokens)}
					label={t("above")}
					onPick={configure && ((tokens) => configure({ idle: { tokens } }))}
					presets={TOKENS}
					value={idle.tokens}
				/>
			</RowList>
			<ErrorLine text={action.error} />
			<RowHeading>{t("models")}</RowHeading>
			<RowNote>{t("modelsNote")}</RowNote>
			{models.kind === "failed" ? <ErrorLine text={models.error} /> : null}
			{models.kind === "unavailable" ? <RowNote>{models.why}</RowNote> : null}
			<RowList>
				{[...offered].map(([model, name]) => (
					<ModelRow
						idle={!idle.except.includes(model)}
						key={model}
						name={name}
						onPick={edit && ((rules) => action.overlap((ctx) => edit.setModel({ model, ...rules }, ctx)))}
						turn={!turn.except.includes(model)}
					/>
				))}
			</RowList>
		</Stack>
	);
}

/** Which rules apply to one model. */
export function ModelRow({
	name,
	turn,
	idle,
	onPick,
}: {
	readonly name: string;
	readonly turn: boolean;
	readonly idle: boolean;
	readonly onPick: ((rules: { turn: boolean; idle: boolean }) => void) | undefined;
}) {
	const { t } = useMessages(messages);
	return (
		<PickRow
			label={name}
			onPick={
				onPick &&
				((picked) =>
					onPick({ turn: picked === "both" || picked === "turn", idle: picked === "both" || picked === "idle" }))
			}
			options={(["both", "turn", "idle", "off"] as const).map((value) => ({ value, label: t(value) }))}
			presentation="dropdown"
			value={turn ? (idle ? "both" : "turn") : idle ? "idle" : "off"}
		/>
	);
}

/** A number picked among `presets`, the current one among them where it is none of them. */
function NumberRow({
	label,
	presets,
	value,
	format,
	onPick,
}: {
	readonly label: string;
	readonly presets: readonly number[];
	readonly value: number;
	readonly format: (value: number) => string;
	readonly onPick: ((value: number) => void) | undefined;
}) {
	const values = [...new Set([...presets, value])].sort((a, b) => a - b);
	return (
		<PickRow
			label={label}
			onPick={onPick && ((picked) => onPick(Number(picked)))}
			options={values.map((each) => ({ value: String(each), label: format(each) }))}
			presentation="dropdown"
			value={String(value)}
		/>
	);
}
