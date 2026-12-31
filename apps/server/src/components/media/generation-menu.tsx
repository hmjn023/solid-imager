import { GenerationMenuContext } from "@solid-imager/ui/media-runtime";
import { usePresetRegistration } from "~/presentation/workspace-navigation";
import type { ParentProps } from "solid-js";
export function GenerationMenuProvider(props: ParentProps) {
	const navigate = usePresetRegistration();
	return (
		<GenerationMenuContext
			value={({ media }) => void navigate(media.mediaSourceId, media.id)}
		>
			{props.children}
		</GenerationMenuContext>
	);
}
