import Monitor from "@lucide/solid/icons/monitor";
import Moon from "@lucide/solid/icons/moon";
import Sun from "@lucide/solid/icons/sun";
import { t } from "@solid-imager/i18n";
import { For, Show } from "solid-js";
import {
	RadioGroup,
	RadioGroupItem,
	RadioGroupItemLabel,
} from "../primitives/radio-group";
import { toast } from "../primitives/toast";
import {
	isThemePreference,
	resolvedTheme,
	setThemePreference,
	themePreference,
} from "./theme";

const THEME_OPTIONS = [
	{
		value: "system" as const,
		icon: Monitor,
		get label() {
			return t("theme.system");
		},
		get description() {
			return t("theme.systemDescription");
		},
	},
	{
		value: "light" as const,
		icon: Sun,
		get label() {
			return t("theme.light");
		},
		get description() {
			return t("theme.lightDescription");
		},
	},
	{
		value: "dark" as const,
		icon: Moon,
		get label() {
			return t("theme.dark");
		},
		get description() {
			return t("theme.darkDescription");
		},
	},
];

function resolvedThemeLabel(): string {
	return t(resolvedTheme() === "dark" ? "theme.dark" : "theme.light");
}

/** A device-local appearance preference, separate from server configuration. */
export function ThemeSettings() {
	const chooseTheme = (value: string) => {
		if (!isThemePreference(value) || value === themePreference()) return;
		const persisted = setThemePreference(value);
		if (!persisted) {
			toast.error(t("theme.saveFailed"));
		}
	};

	return (
		<fieldset class="min-w-0 space-y-5 border-border border-b pb-8">
			<legend class="mb-4 block font-semibold text-base text-foreground">
				{t("theme.category")}
			</legend>
			<p class="text-muted-foreground text-sm">{t("theme.description")}</p>
			<div class="space-y-3">
				<RadioGroup
					aria-describedby="color-theme-hint"
					aria-label={t("theme.category")}
					class="grid gap-2 sm:grid-cols-3"
					name="color-theme"
					onChange={chooseTheme}
					value={themePreference()}
				>
					<For each={THEME_OPTIONS}>
						{(option) => {
							const Icon = option.icon;
							return (
								<RadioGroupItem
									class={
										themePreference() === option.value
											? "min-h-11 items-start gap-3 rounded-md border border-primary bg-accent/60 p-3 text-sm transition-colors"
											: "min-h-11 items-start gap-3 rounded-md border border-border bg-card p-3 text-sm transition-colors hover:bg-muted/60"
									}
									value={option.value}
								>
									<RadioGroupItemLabel class="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 font-normal leading-normal">
										<span
											aria-hidden="true"
											class={
												themePreference() === option.value
													? "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-sm bg-primary text-primary-foreground"
													: "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-sm bg-muted text-muted-foreground"
											}
										>
											<Icon size={15} />
										</span>
										<span class="min-w-0 space-y-0.5">
											<span class="block font-medium text-foreground leading-5">
												{option.label}
											</span>
											<span class="block text-muted-foreground text-xs leading-4">
												{option.description}
											</span>
										</span>
									</RadioGroupItemLabel>
								</RadioGroupItem>
							);
						}}
					</For>
				</RadioGroup>
				<p id="color-theme-hint" class="text-muted-foreground text-xs">
					{t("theme.hint")}
					<Show when={themePreference() === "system"}>
						{" "}
						{t("theme.currentApplied", { theme: resolvedThemeLabel() })}
					</Show>
				</p>
			</div>
		</fieldset>
	);
}
