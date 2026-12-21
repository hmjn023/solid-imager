// Adapted from the Solid UI v2 tabs registry recipe.
import { renderAs, type PolymorphicProps } from "../utils/polymorphic";
import {
	TabsPanel as TabsContentPrimitive,
	TabsList as TabsListPrimitive,
	Tabs as TabsRoot,
	TabsTab as TabsTriggerPrimitive,
} from "@ui-sdk/solid/tabs";
import type { ComponentProps, ValidComponent } from "@solidjs/web";
import { createContext, omit, useContext } from "solid-js";

import { cn } from "../utils/cn";

type TabsVariant = "segmented" | "underline";

const TabsVariantContext = createContext<() => TabsVariant>(() => "segmented");

type TabsProps = Omit<
	ComponentProps<typeof TabsRoot<string>>,
	"onChange" | "onValueChange" | "activation"
> & {
	onChange?: (value: string) => void;
	activationMode?: "automatic" | "manual";
	variant?: TabsVariant;
};
const Tabs = (props: TabsProps) => (
	<TabsVariantContext value={() => props.variant ?? "segmented"}>
		<TabsRoot
			{...omit(props, "onChange", "activationMode", "orientation", "variant")}
			data-orientation={props.orientation ?? "horizontal"}
			data-variant={props.variant ?? "segmented"}
			orientation={props.orientation ?? "horizontal"}
			activation={props.activationMode}
			onValueChange={(value) => {
				if (value !== null) props.onChange?.(value);
			}}
		/>
	</TabsVariantContext>
);

type TabsListProps = Omit<ComponentProps<typeof TabsListPrimitive>, "class"> & {
	class?: string | undefined;
	variant?: TabsVariant;
};

const TabsList = <T extends ValidComponent = "div">(
	props: PolymorphicProps<T, TabsListProps>,
) => {
	const inheritedVariant = useContext(TabsVariantContext);
	const variant = () => props.variant ?? inheritedVariant();
	const others = omit(
		props as TabsListProps & { as?: T },
		"class",
		"as",
		"render",
		"variant",
	);
	return (
		<TabsListPrimitive
			{...others}
			data-variant={variant()}
			render={props.as ? renderAs(() => props.as) : props.render}
			class={cn(
				variant() === "underline"
					? "inline-flex max-w-full items-center gap-1 rounded-none border-border border-b bg-transparent p-0 text-muted-foreground"
					: "inline-flex min-h-10 max-w-full items-center justify-center rounded-md bg-muted p-1 text-muted-foreground",
				props.class,
			)}
		/>
	);
};

type TabsTriggerProps = Omit<
	ComponentProps<typeof TabsTriggerPrimitive>,
	"class"
> & {
	class?: string | undefined;
	variant?: TabsVariant;
};

const TabsTrigger = <T extends ValidComponent = "button">(
	props: PolymorphicProps<T, TabsTriggerProps>,
) => {
	const inheritedVariant = useContext(TabsVariantContext);
	const variant = () => props.variant ?? inheritedVariant();
	const others = omit(
		props as TabsTriggerProps & { as?: T },
		"class",
		"as",
		"render",
		"variant",
	);
	return (
		<TabsTriggerPrimitive
			{...others}
			data-variant={variant()}
			render={props.as ? renderAs(() => props.as) : props.render}
			class={cn(
				variant() === "underline"
					? "relative -mb-px inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-none border-transparent border-b-2 bg-transparent px-3 py-2 font-medium text-muted-foreground text-sm no-underline ring-offset-background motion-safe:transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[selected]:border-primary data-[selected]:bg-transparent data-[selected]:text-primary data-[selected]:shadow-none sm:min-h-9"
					: "inline-flex items-center justify-center whitespace-nowrap rounded-sm px-3 py-1.5 font-medium text-sm no-underline ring-offset-background motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[selected]:bg-card data-[selected]:text-foreground data-[selected]:shadow-2xs",
				props.class,
			)}
		/>
	);
};

type TabsContentProps = Omit<
	ComponentProps<typeof TabsContentPrimitive>,
	"class" | "aria-hidden"
> & {
	forceMount?: boolean;
	"aria-hidden"?:
		| Exclude<
				ComponentProps<typeof TabsContentPrimitive>["aria-hidden"],
				boolean
		  >
		| boolean;
	class?: string | undefined;
};

const TabsContent = <T extends ValidComponent = "div">(
	props: PolymorphicProps<T, TabsContentProps>,
) => {
	const others = omit(
		props as TabsContentProps & { as?: T },
		"class",
		"as",
		"render",
		"forceMount",
		"aria-hidden",
	);
	return (
		<TabsContentPrimitive
			{...others}
			render={props.as ? renderAs(() => props.as) : props.render}
			keepMounted={props.forceMount}
			aria-hidden={
				typeof props["aria-hidden"] === "boolean"
					? props["aria-hidden"]
						? "true"
						: "false"
					: props["aria-hidden"]
			}
			class={cn(
				"mt-2 motion-safe:transition-opacity motion-safe:duration-150 motion-safe:ease-out motion-safe:starting:opacity-60 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
				props.class,
			)}
		/>
	);
};

export type { TabsListProps, TabsProps, TabsTriggerProps, TabsVariant };
export { Tabs, TabsContent, TabsList, TabsTrigger };
