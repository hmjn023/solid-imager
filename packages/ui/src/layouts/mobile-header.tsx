import { t } from "@solid-imager/i18n";
import type { DialogController } from "@ui-sdk/solid/dialog";
import { createSignal, onSettled, type Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Button } from "../primitives/button";
import { SheetTrigger } from "../primitives/sheet";
import { Image, Menu, Search } from "../workspace/icons";

export function MobileHeader(props: {
	menuController: DialogController;
	onOpenCommandPalette?: () => void;
	renderPendingDownloadsIndicator?: (compact: Accessor<boolean>) => JSX.Element;
}) {
	const [menuReady, setMenuReady] = createSignal(false);
	onSettled(() => {
		setMenuReady(true);
	});

	return (
		<header class="flex h-14 shrink-0 items-center gap-2 border-border border-b bg-surface-subtle px-3 md:hidden">
			<SheetTrigger
				aria-label={t("mobileHeader.openMenu")}
				as={Button}
				class="size-11 p-0"
				controller={props.menuController}
				disabled={!menuReady()}
				size="icon"
				variant="ghost"
			>
				<Menu aria-hidden="true" size={19} />
			</SheetTrigger>
			<div class="flex min-w-0 flex-1 items-center gap-2">
				<span class="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
					<Image aria-hidden="true" size={15} />
				</span>
				<strong class="min-w-0 truncate font-semibold text-base text-foreground">
					{t("sidebar.solidImager")}
				</strong>
			</div>
			{props.onOpenCommandPalette ? (
				<Button
					aria-label={t("sidebar.quickActions")}
					class="size-11 p-0"
					onClick={props.onOpenCommandPalette}
					size="icon"
					variant="ghost"
				>
					<Search aria-hidden="true" size={18} />
				</Button>
			) : null}
			{props.renderPendingDownloadsIndicator?.(() => true)}
		</header>
	);
}
