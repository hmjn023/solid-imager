import { implement } from "@orpc/server";
import { appContract } from "@solid-imager/core/contract";
import { featureRouters } from "./feature-routers";
import { configRouter } from "./routers/config-router";
import { healthRouter } from "./routers/health-router";

/**
 * Server implementation of the shared API contract.
 *
 * Keeping the contract on the implementer makes every server procedure
 * compile against the same contract consumed by Desktop SPA, CLI, and xtracter.
 */
export const appRouter = implement(appContract).router({
	...featureRouters,
	config: configRouter,
	health: healthRouter,
});
