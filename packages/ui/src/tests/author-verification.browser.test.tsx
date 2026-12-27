import type { Author } from "@solid-imager/core/authors";
import { t } from "@solid-imager/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { test, expect } from "vitest";
import { page } from "vitest/browser";
import { AuthorDetailPanel } from "../screens/manager/authors/author-detail-panel";
import type { AuthorManagementActions } from "../screens/manager/authors.types";
import { renderComponent } from "./render-component";

test.for([false, true])(
	"extension verification available = %s",
	async (enabled, { onTestFinished }) => {
		const client = new QueryClient();
		onTestFinished(
			renderComponent(() => (
				<QueryClientProvider client={client}>
					<AuthorDetailPanel
						author={
							{
								id: "fixture",
								name: "Artist",
								accounts: [],
							} as unknown as Author
						}
						actions={
							{ accountVerificationEnabled: enabled } as AuthorManagementActions
						}
						busy={false}
						onVerificationSaved={async () => {}}
						onUpdateName={() => {}}
					/>
				</QueryClientProvider>
			)),
		);
		await expect
			.element(page.getByText(t("authors.authorManagementName")))
			.toBeVisible();
		const verify = page.getByText(
			t("authorAccountVerification.currentXUsername"),
		);
		if (enabled) await expect.element(verify).toBeVisible();
		else await expect.element(verify).not.toBeInTheDocument();
	},
);
