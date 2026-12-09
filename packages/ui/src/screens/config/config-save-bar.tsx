import { t } from "@solid-imager/i18n";
import { Show } from "solid-js";
import { Button } from "../../primitives/button";
import {
	type ConfigForm,
	getInvalidCategories,
	SETTINGS_CATEGORIES,
} from "./config-form";

export function ConfigSaveBar(props: {
	form: ConfigForm;
	onDiscard: () => void;
}) {
	return (
		<props.form.Subscribe
			selector={(state) => ({
				canSubmit: state.canSubmit,
				invalidCategories: getInvalidCategories(
					state.fieldMeta,
					state.errorMap.onChange,
				),
				isDirty: state.isDirty,
				isSubmitting: state.isSubmitting,
			})}
		>
			{(state) => {
				const invalidLabels = () =>
					SETTINGS_CATEGORIES.filter((category) =>
						state().invalidCategories.has(category.value),
					).map((category) => category.label);
				return (
					<Show when={state().isDirty}>
						<div class="shrink-0 border-border border-t bg-card px-4 py-3">
							<div class="flex flex-wrap items-center justify-end gap-2">
								<Show
									fallback={
										<span class="mr-auto text-muted-foreground text-sm">
											{t("configScreen.unsavedChanges")}
										</span>
									}
									when={invalidLabels().length > 0}
								>
									<span class="mr-auto text-destructive text-sm" role="alert">
										{t("configScreen.fixErrorsInCategories", {
											categories: invalidLabels().join(", "),
										})}
									</span>
								</Show>
								<Button
									class="min-h-11 sm:min-h-9"
									disabled={state().isSubmitting}
									onClick={props.onDiscard}
									type="button"
									variant="outline"
								>
									{t("actions.discard")}
								</Button>
								<Button
									class="min-h-11 sm:min-h-9"
									disabled={!state().canSubmit || state().isSubmitting}
									type="submit"
								>
									{state().isSubmitting
										? t("status.saving")
										: t("actions.saveChanges")}
								</Button>
							</div>
						</div>
					</Show>
				);
			}}
		</props.form.Subscribe>
	);
}
