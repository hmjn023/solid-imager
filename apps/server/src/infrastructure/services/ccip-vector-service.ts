import type { ILogger } from "@solid-imager/application/logging";
import { CcipVectorService } from "@solid-imager/application/ccip";
import { PostgresCcipVectorStore } from "~/infrastructure/ai/postgres-ccip-vector-store";
import { db } from "~/infrastructure/db";
import { tryCurrentRegionVectorProfile } from "~/infrastructure/jobs/region-vectors";
import { services } from "~/infrastructure/service-registry";
import { taggingService } from "~/infrastructure/services/tagging-service";

let service: CcipVectorService | null = null;
let configuredLogger: ILogger | undefined;

export function configureCcipVectorService(logger: ILogger): void {
	configuredLogger = logger;
}

export function getCcipVectorService(): CcipVectorService {
	if (!service) {
		service = new CcipVectorService({
			mediaRepository: services.getMediaRepository(),
			sourceRepository: services.getSourceRepository(),
			taggingService,
			vectorStore: new PostgresCcipVectorStore(db, configuredLogger, () =>
				tryCurrentRegionVectorProfile("ccip"),
			),
			logger: configuredLogger,
		});
	}
	return service;
}

export const ccipVectorService = new Proxy({} as CcipVectorService, {
	get(_target, property) {
		const instance = getCcipVectorService();
		const value = instance[property as keyof CcipVectorService];
		return typeof value === "function" ? value.bind(instance) : value;
	},
});
