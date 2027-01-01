import { randomUUID } from "node:crypto";
import { copyFile, link, mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { defaultAppConfig } from "@solid-imager/core/config";
import { generationArtifacts, generationPresets, generationRuns, authorAccounts, authors, mediaAuthors, mediaUrls, mediaGenerationInfo, medias, mediaSources } from "@solid-imager/db/schema";
import { tagDictionaryAttributes, tagDictionarySnapshots, tagDictionaryTags, tagDictionaryWiki } from "@solid-imager/db/schema";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import sharp from "sharp";
import { createPglite } from "@solid-imager/backend/db/pglite";
import { clusteringRecord, seedClusteringResults } from "../src/tests/fixtures/character-clustering-results";
import {
  E2E_WRONG_AUTHOR_ID, E2E_CORRECT_AUTHOR_ID, E2E_COAUTHOR_ID,
  E2E_PRIMARY_FILE_NAME,
  E2E_PRIMARY_MEDIA_ID,
  E2E_SIMILAR_FILE_NAME,
  E2E_SIMILAR_MEDIA_ID,
  E2E_SOURCE_ID,
  E2E_SOURCE_NAME,
  longNameFixtures,
} from "../src/tests/e2e/support/fixture";

const appRoot = path.resolve(import.meta.dirname, "..");
// Three pages cover restored scrolling and the next-page fetch while avoiding
// the I/O cost of the oversized fixture used by older runs.
const E2E_PAGINATED_MEDIA_COUNT = 600;

export type IsolatedRuntime = {
  routeTreePath: string;
};

export function assertSafeRuntimeDir(runtimeDir: string, allowedRuntimeRoot: string): void {
  const resolvedRoot = path.resolve(allowedRuntimeRoot);
  const relative = path.relative(resolvedRoot, runtimeDir);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Runtime directory must be a child of ${resolvedRoot}, received ${runtimeDir}`);
  }
}

function createImageSvg(accentColor: string, backgroundColor: string): Buffer {
  return Buffer.from(`
		<svg width="256" height="256" viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg">
			<rect width="256" height="256" fill="${backgroundColor}" />
			<circle cx="128" cy="128" r="84" fill="${accentColor}" />
			<path d="M48 184 L104 120 L144 160 L184 96 L224 184 Z" fill="#ffffff" fill-opacity="0.85" />
		</svg>
	`);
}

async function linkFixture(sourcePath: string, targetPath: string): Promise<void> {
  try {
    await link(sourcePath, targetPath);
  } catch {
    // Hard links are cheap on the local E2E filesystem. Keep a copy fallback
    // for filesystems that do not support them.
    await copyFile(sourcePath, targetPath);
  }
}

export async function seedMediaFixtures(runtimeDir: string): Promise<void> {
  const mediaDir = path.join(runtimeDir, "media");
  const thumbnailDir = path.join(runtimeDir, "thumbnails", E2E_SOURCE_ID);
  const smallThumbnailDir = path.join(thumbnailDir, "256");
  await mkdir(mediaDir, { recursive: true });
  await mkdir(thumbnailDir, { recursive: true });
  await mkdir(smallThumbnailDir, { recursive: true });

  const primaryPath = path.join(mediaDir, E2E_PRIMARY_FILE_NAME);
  const review = process.env.UI_REVIEW_FIXTURE === "1";
  const similarHeight = review ? 384 : 256;
  const similarPath = path.join(mediaDir, E2E_SIMILAR_FILE_NAME);
  await Promise.all([
    sharp(createImageSvg("#4f46e5", "#e0e7ff")).png().toFile(primaryPath),
    sharp(createImageSvg("#6366f1", "#eef2ff"))
      .resize(256, similarHeight, { fit: "contain", background: "#eef2ff" })
      .png().toFile(similarPath),
  ]);

  await Promise.all([
    sharp(primaryPath)
      .resize({ width: 512, height: 512, fit: "inside" })
      .webp()
      .toFile(path.join(thumbnailDir, `${E2E_PRIMARY_MEDIA_ID}.webp`)),
    sharp(similarPath)
      .resize({ width: 512, height: 512, fit: "inside" })
      .webp()
      .toFile(path.join(thumbnailDir, `${E2E_SIMILAR_MEDIA_ID}.webp`)),
  ]);

  const [primaryStats, similarStats] = await Promise.all([stat(primaryPath), stat(similarPath)]);
  const paginatedMedia = Array.from({ length: E2E_PAGINATED_MEDIA_COUNT }, (_, index) => ({
    id: randomUUID(),
    fileName: `e2e-scroll-${String(index + 1).padStart(4, "0")}.png`,
  }));
  if (review) {
    // Keep the collection size and the first page unchanged.
    paginatedMedia.splice(-longNameFixtures.length, longNameFixtures.length, ...longNameFixtures);
  }
  const primaryThumbnailPath = path.join(
    thumbnailDir,
    `${E2E_PRIMARY_MEDIA_ID}.webp`,
  );
  const similarThumbnailPath = path.join(
    thumbnailDir,
    `${E2E_SIMILAR_MEDIA_ID}.webp`,
  );
  await Promise.all(
    [
      linkFixture(
        primaryThumbnailPath,
        path.join(smallThumbnailDir, `${E2E_PRIMARY_MEDIA_ID}.webp`),
      ),
      linkFixture(
        similarThumbnailPath,
        path.join(smallThumbnailDir, `${E2E_SIMILAR_MEDIA_ID}.webp`),
      ),
      ...paginatedMedia.flatMap(({ id, fileName }) => [
        linkFixture(primaryPath, path.join(mediaDir, fileName)),
        linkFixture(primaryThumbnailPath, path.join(thumbnailDir, `${id}.webp`)),
        linkFixture(
          primaryThumbnailPath,
          path.join(smallThumbnailDir, `${id}.webp`),
        ),
      ]),
    ],
  );

  const pgliteDir = path.join(runtimeDir, "pglite");
  const client = createPglite(pgliteDir);
  const { recordDetections, relations } = await import("@solid-imager/db");
  const db = drizzle({ client, relations });

  try {
    await migrate(db, { migrationsFolder: path.join(appRoot, "drizzle") });
    const seededAt = new Date();
    await db.insert(tagDictionaryTags).values({
      name: "wavy_hair",
      category: 0,
      postCount: 100,
      japanese: "ウェーブヘア",
      aliases: ["waved_hair"],
      searchText: "wavy hair\nwaved hair",
    });
    await db.insert(tagDictionaryWiki).values({
      name: "wavy_hair",
      body: "Hair that falls in waves.",
      otherNames: ["波状の髪"],
      updatedAt: "2026-06-01T00:00:00.000Z",
    });
    await db.insert(tagDictionaryAttributes).values({
      name: "wavy_hair",
      attributes: ["头发", "发型"],
    });
    await db.insert(tagDictionarySnapshots).values([
      { source: "tags", version: "2026-11-16T11:07:21Z", count: 1 },
      { source: "wiki", version: "2026-06-01", count: 1 },
      { source: "attributes", version: "2026-08-20", count: 1 },
    ]);
    await db.insert(mediaSources).values({
      id: E2E_SOURCE_ID,
      name: E2E_SOURCE_NAME,
      description: "Isolated media source for browser tests",
      type: "local",
      connectionInfo: { path: mediaDir },
      createdAt: seededAt,
      updatedAt: seededAt,
    });
    await db.insert(medias).values([
      {
        id: E2E_PRIMARY_MEDIA_ID,
        mediaSourceId: E2E_SOURCE_ID,
        filePath: E2E_PRIMARY_FILE_NAME,
        fileName: E2E_PRIMARY_FILE_NAME,
        mediaType: "image",
        width: 256,
        height: 256,
        fileSize: primaryStats.size,
        description: "Primary browser fixture media",
        createdAt: primaryStats.birthtime,
        modifiedAt: primaryStats.mtime,
        indexedAt: seededAt,
        status: "active",
      },
      {
        id: E2E_SIMILAR_MEDIA_ID,
        mediaSourceId: E2E_SOURCE_ID,
        filePath: E2E_SIMILAR_FILE_NAME,
        fileName: E2E_SIMILAR_FILE_NAME,
        mediaType: "image",
        width: 256,
        height: similarHeight,
        fileSize: similarStats.size,
        description: process.env.UI_REVIEW_FIXTURE === "1"
          ? Array.from({ length: 24 }, (_, i) => `撮影メモ ${i + 1}　空の色と山の輪郭を比較するため、時間帯を変えて撮影。雲の流れや光の変化も記録した。`).join("\n")
          : "Similarity candidate browser fixture media",
        createdAt: similarStats.birthtime,
        modifiedAt: similarStats.mtime,
        indexedAt: seededAt,
        status: "active",
      },
      ...paginatedMedia.map(({ id, fileName }, index) => {
        // Keep the synthetic sort order independent of the migration duration.
        const createdAt = new Date(primaryStats.birthtime.getTime() - (index + 2) * 1000);
        return {
          id,
          mediaSourceId: E2E_SOURCE_ID,
          filePath: fileName,
          fileName,
          mediaType: "image" as const,
          width: 256,
          height: 256,
          fileSize: primaryStats.size,
          description: "Paginated browser scroll fixture media",
          createdAt,
          // The linked images share the original mtime. A newer DB generation
          // would enqueue thumbnail regeneration on every grid visit.
          modifiedAt: primaryStats.mtime,
          indexedAt: seededAt,
          status: "active" as const,
        };
      }),
    ]);
    // Seed real detection results so the review screen reads the same rows that registration updates.
    const { regionSource } = await import("@solid-imager/backend/services/region-source");
    for (const { id } of paginatedMedia.slice(0, 2)) {
      const source = await regionSource(id, db);
      await recordDetections(db, source, [0, 128].map(x => ({
        label: "person", score: 0.95, bbox: { x1: x, y1: 0, x2: x + 128, y2: 256 },
      })), "fixture", "1");
    }
    await db.insert(authors).values([
      { id: E2E_WRONG_AUTHOR_ID, name: "E2E incorrect author" },
      { id: E2E_CORRECT_AUTHOR_ID, name: "E2E correct author" },
      { id: E2E_COAUTHOR_ID, name: "E2E coauthor" },
    ]);
    await db.insert(authorAccounts).values([
      { authorId: E2E_WRONG_AUTHOR_ID, platform: "twitter", accountId: "legacy_wrong" },
      { authorId: E2E_CORRECT_AUTHOR_ID, platform: "twitter", accountId: "actual_creator", remoteId: "1234567890123456789", displayName: "E2E current profile" },
    ]);
    await db.insert(mediaAuthors).values([
      { mediaId: E2E_PRIMARY_MEDIA_ID, authorId: E2E_WRONG_AUTHOR_ID },
      { mediaId: E2E_PRIMARY_MEDIA_ID, authorId: E2E_COAUTHOR_ID },
    ]);
    if (process.env.UI_REVIEW_FIXTURE === "1") {
      const image = { sourceId: E2E_SOURCE_ID, mediaId: E2E_SIMILAR_MEDIA_ID };
      const presets = ["character", "outfit", "style"].map((kind, index) => ({
        id: crypto.randomUUID(), kind, name: ["Alice", "Blue coat", "Watercolor"][index],
        positivePrompt: kind, negativePrompt: "", references: [image], thumbnail: image, models: [], loras: [],
      }));
      await db.insert(generationPresets).values(presets.map(({ id, name, kind, ...settings }) => ({ id, name, kind, settings })));
      const runId = crypto.randomUUID();
      const settings = { presets, positive: "sky", negative: "", useLoras: true, useReferences: true, references: [image], seed: 42 };
      const snapshot = { settings, revision: "review", model: "Anima", positive: "character, outfit, style, sky", negative: "", references: [image], loras: [], changes: [] };
      await db.insert(generationRuns).values({ id: runId, planId: "external", promptId: "review", snapshot });
      await db.insert(generationArtifacts).values({ mediaId: E2E_PRIMARY_MEDIA_ID, runId, artifactId: "review", output: { artifactId: "review", node: "1", row: 0, batch: 0, positive: "sky", negative: "", seed: "123" } });
    }
    await db.insert(mediaUrls).values({ mediaId: E2E_PRIMARY_MEDIA_ID, url: "https://x.com/actual_creator/status/1234567890123456789" });
    await db.insert(mediaGenerationInfo).values([
      {
        mediaId: E2E_PRIMARY_MEDIA_ID,
        metadata: { fixture: "e2e-primary" },
        ...(process.env.UI_REVIEW_FIXTURE === "1" ? { prompt: "embedded sky", workflow: { model: "Anima" } } : {}),
      },
      {
        mediaId: E2E_SIMILAR_MEDIA_ID,
        metadata: { fixture: "e2e-similar" },
      },
      ...paginatedMedia.map(({ id }) => ({
        mediaId: id,
        metadata: { fixture: "e2e-scroll" },
      })),
    ]);
  } finally {
    await client.close();
  }
  await seedClusteringResults(path.join(runtimeDir, "character-clustering"), [
    clusteringRecord(E2E_PRIMARY_MEDIA_ID, E2E_PRIMARY_FILE_NAME),
    clusteringRecord(E2E_SIMILAR_MEDIA_ID, E2E_SIMILAR_FILE_NAME),
    ...paginatedMedia.slice(0, 598).map(({ id, fileName }) => clusteringRecord(id, fileName)),
  ].map((record, index) => ({ ...record, characters: index === 0 ? [{ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Fixture Character" }] : [] })), { groupsEnd: 300 });
}

async function createRouteTreePlaceholder(runtimeDir: string): Promise<string> {
  const routeTreePath = path.join(runtimeDir, "routeTree.generated.ts");
  await writeFile(routeTreePath, "export const __isolatedRouteTreePlaceholder = true;\n");
  return routeTreePath;
}

export async function prepareRuntimeDirectory(runtimeDir: string): Promise<IsolatedRuntime> {
  await rm(runtimeDir, { recursive: true, force: true });
  await mkdir(runtimeDir, { recursive: true });

  const config = {
    ...defaultAppConfig,
    jobs: {
      ...defaultAppConfig.jobs,
      concurrency: 1,
      aiConcurrency: 1,
      pollIntervalMs: 100,
      enableAutoTagging: false,
      enableAutoCcipExtraction: false,
    },
    storage: {
      ...defaultAppConfig.storage,
      thumbnailDir: path.join(runtimeDir, "thumbnails"),
    },
  };
  await writeFile(path.join(runtimeDir, "config.json"), JSON.stringify(config, null, 2));
  return { routeTreePath: await createRouteTreePlaceholder(runtimeDir) };
}
