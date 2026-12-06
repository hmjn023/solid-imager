import {
	dynamic,
	type ComponentProps,
	type JSX,
	type ValidComponent,
} from "@solidjs/web";
import { omit } from "solid-js";

export type PolymorphicProps<Tag extends ValidComponent, Props> = Props & {
	as?: Tag;
} & Omit<ComponentProps<Tag>, keyof Props | "as">;

export function Polymorphic<Tag extends ValidComponent>(
	props: ComponentProps<Tag> & { as: Tag },
): JSX.Element {
	const Tag = dynamic<ValidComponent>(() => props.as as Tag);
	return <Tag {...omit(props, "as")} />;
}

export function renderAs(as: () => ValidComponent | undefined) {
	const Tag = dynamic(as);
	return (partProps: Record<string, unknown>): JSX.Element => (
		<Tag {...partProps} />
	);
}
