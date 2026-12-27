import { count, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@solid-imager/backend/db";
import { AuthorRepository } from "@solid-imager/backend/db/repositories";
import { services } from "@solid-imager/backend/service-registry";
import {
	authors,
	mediaAuthors,
	mediaSources,
	medias,
} from "@solid-imager/db/schema";
import { BackupService } from "@solid-imager/backend/services/backup-service";

beforeAll(() => services.registerAuthorRepository(AuthorRepository));

describe("BackupService Performance", () => {
	const testSourceId = "dce7b2a1-93ba-4c49-b1eb-f25dafb12949";

	it("should restore 1000 items efficiently", async () => {
		await db.insert(mediaSources).values({
			id: testSourceId,
			name: "Perf Test Source",
			type: "s3", // Bypass fs.access check
			connectionInfo: { path: "/perf-test" },
		});
		const itemCount = 1000;
		const items = Array.from({ length: itemCount }, (_, i) => ({
			filePath: `image-${i}.png`,
			fileName: `image-${i}.png`,
			mediaType: "image",
			width: 800,
			height: 600,
			fileSize: 1024,
			createdAt: new Date().toISOString(),
			modifiedAt: new Date().toISOString(),
			tags: [
				{ name: `Tag A ${i % 10}`, type: "positive" },
				{ name: `Tag B ${i % 20}`, type: "positive" },
			],
			authors: [{ name: `Author ${i % 5}` }],
			projects: [{ name: `Project ${i % 3}` }],
		}));

		const startTime = performance.now();
		const result = await BackupService.restoreSource(testSourceId, items);
		const endTime = performance.now();

		const duration = endTime - startTime;
		console.log(`Restored ${itemCount} items in ${duration.toFixed(2)}ms`);

		expect(result.processed).toBe(itemCount);
		expect(result.errors).toHaveLength(0);

		const [restored] = await db
			.select({ total: count() })
			.from(medias)
			.where(eq(medias.mediaSourceId, testSourceId));
		expect(restored.total).toBe(itemCount);
		const [links] = await db.select({ total: count() }).from(mediaAuthors);
		const [uniqueAuthors] = await db.select({ total: count() }).from(authors);
		expect(links.total).toBe(itemCount);
		expect(uniqueAuthors.total).toBe(5);
		expect(duration).toBeLessThan(5000);
	});
});
