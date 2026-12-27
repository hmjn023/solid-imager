// Hutch supplies this SDK module at build time. The npm bootstrap has no types.
declare module "electrobun/bun/utils" {
	export function quit(code?: number): boolean;
}
