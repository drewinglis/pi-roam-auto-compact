// The page: the kind's Settings part.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CompressIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { AutoCompactKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { AutoCompactSettings, SETTINGS_READ } from "./settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, AutoCompactKind, {
		title: messages.message("title"),
		icon: CompressIcon,
		views: [],
		configuration: true,
		settings: { component: AutoCompactSettings, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
});
