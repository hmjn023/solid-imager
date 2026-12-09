/**
 * Class Name Utility for UI Components
 * Extracted from src/lib/utils.ts
 * Utility for merging Tailwind CSS classes
 */

import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const twMerge = extendTailwindMerge({
	extend: {
		classGroups: {
			"max-h": ["max-h-combobox-popup"],
		},
	},
});

export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs));
}
