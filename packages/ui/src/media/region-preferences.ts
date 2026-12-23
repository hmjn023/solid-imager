import { regionExtractionSchema } from "@solid-imager/core/tagging";
import * as ark from "@solid-imager/core/validation";
import { createSignal } from "solid-js";
const key = "solid-imager.region-preferences.v1";
const schema = regionExtractionSchema.extend({
	transparent: ark.boolean(),
	showExcluded: ark.boolean(),
});
const defaults = {
	ccip: false,
	gemma2: false,
	pixai: false,
	transparent: false,
	showExcluded: false,
};
function read() {
	try {
		const parsed = schema.safeParse(
			JSON.parse(localStorage.getItem(key) ?? "null"),
		);
		return parsed.success ? parsed.data : defaults;
	} catch {
		return defaults;
	}
}
export function createRegionPreferences() {
	const [settings, setSettings] = createSignal(defaults);
	function update(name: keyof typeof defaults, value: boolean) {
		setSettings((current) => {
			const next = { ...current, [name]: value };
			try {
				localStorage.setItem(key, JSON.stringify(next));
			} catch {
				// Browsers can disable storage. Keep the settings for this session.
			}
			return next;
		});
	}
	return { settings, update, load: () => setSettings(read()) };
}
