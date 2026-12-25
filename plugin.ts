// The maker of the plugin's names: each is `drewinglis.auto-compact.<short>`. It imports nothing of the plugin's, so every
// file declaring a name imports it without a cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of the plugin's names. */
export const autoCompactPlugin = plugin("drewinglis.auto-compact");
