import { defineNitroConfig } from "nitro/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineNitroConfig({
  preset: "bun",
  ...(process.env.SOLID_IMAGER_DESKTOP_BUILD === "1" && {
    entry: path.join(__dirname, "server/desktop.ts"),
    output: {
      dir: path.join(__dirname, ".output/desktop"),
      serverDir: path.join(__dirname, ".output/desktop/server"),
      publicDir: path.join(__dirname, ".output/desktop/public"),
    },
  }),
  plugins: [path.join(__dirname, "server/plugins/bootstrap.ts")],
  // Nitro's default development runner is a Node worker. The server uses
  // Bun-only APIs such as Bun.SQL and Bun.Image, so keep the dev environment
  // on Bun even when the package manager invokes Vite through Node.
  devServer: {
    runner: "bun-process",
  },
  rollupConfig: {
    external: ["dghs-imgutils-rs"],
  },
  hooks: {
    compiled: (nitro) => {
      const serverDir = nitro.options.output.serverDir;
      const libsDir = path.join(serverDir, "_libs");

      // Keep the worker beside the server entry in both development and production.
      fs.copyFileSync(
        fileURLToPath(import.meta.resolve("@solid-imager/backend/ai/inference-worker.cjs")),
        path.join(serverDir, "inference-worker.cjs"),
      );

      // Resolve the source directory of pglite assets from node_modules
      const pgliteLocalPath = path.resolve(
        __dirname,
        "node_modules/@electric-sql/pglite/package.json",
      );
      const pgliteRootPath = path.resolve(
        __dirname,
        "../../node_modules/@electric-sql/pglite/package.json",
      );
      const pglitePkgPath = path.dirname(
        fs.existsSync(pgliteLocalPath) ? pgliteLocalPath : pgliteRootPath,
      );
      const pgliteDistPath = path.join(pglitePkgPath, "dist");
      const pgvectorLocalPath = path.resolve(
        __dirname,
        "node_modules/@electric-sql/pglite-pgvector/package.json",
      );
      const pgvectorRootPath = path.resolve(
        __dirname,
        "../../node_modules/@electric-sql/pglite-pgvector/package.json",
      );
      const pgvectorPkgPath = path.dirname(
        fs.existsSync(pgvectorLocalPath) ? pgvectorLocalPath : pgvectorRootPath,
      );

      const assetsToCopy = [
        {
          name: "pglite.data",
          source: path.join(pgliteDistPath, "pglite.data"),
          outputDir: libsDir,
        },
        {
          name: "pglite.wasm",
          source: path.join(pgliteDistPath, "pglite.wasm"),
          outputDir: libsDir,
        },
        {
          name: "vector.tar.gz",
          source: path.join(pgvectorPkgPath, "dist/vector.tar.gz"),
          // pgvector is bundled into server/index.mjs, so its import.meta.url
          // resolves relative to the server output root rather than _libs.
          outputDir: serverDir,
        },
      ];

      for (const asset of assetsToCopy) {
        const destination = path.join(asset.outputDir, asset.name);

        if (fs.existsSync(asset.source)) {
          if (!fs.existsSync(asset.outputDir)) {
            fs.mkdirSync(asset.outputDir, { recursive: true });
          }
          fs.copyFileSync(asset.source, destination);
          console.log(`[Nitro] Successfully copied ${asset.name} to ${destination}`);
        } else {
          console.warn(`[Nitro] Warning: ${asset.name} not found at ${asset.source}`);
        }
      }

      const dghsLocalPath = path.resolve(__dirname, "node_modules/dghs-imgutils-rs");
      const dghsRootPath = path.resolve(
        __dirname,
        "../../node_modules/dghs-imgutils-rs",
      );
      const dghsPackagePath = fs.existsSync(path.join(dghsLocalPath, "package.json"))
        ? dghsLocalPath
        : dghsRootPath;
      const dghsRequiredFiles = ["package.json", "index.js"];
      const missingDghsFiles = dghsRequiredFiles.filter(
        (fileName) => !fs.existsSync(path.join(dghsPackagePath, fileName)),
      );
      const dghsNativeFiles = fs
        .readdirSync(dghsPackagePath)
        .filter((fileName) => fileName.endsWith(".node"));
      if (missingDghsFiles.length > 0 || dghsNativeFiles.length === 0) {
        throw new Error(
          `[Nitro] dghs-imgutils-rs runtime files are incomplete at ${dghsPackagePath}: ` +
            `missing=${missingDghsFiles.join(",") || "none"}, ` +
            `native=${dghsNativeFiles.join(",") || "none"}`,
        );
      }
      const dghsOutputPath = path.join(
        serverDir,
        "_libs",
        "dghs-imgutils-rs",
      );
      fs.mkdirSync(dghsOutputPath, { recursive: true });
      for (const fileName of [...dghsRequiredFiles, ...dghsNativeFiles]) {
        fs.copyFileSync(
          path.join(dghsPackagePath, fileName),
          path.join(dghsOutputPath, fileName),
        );
      }
      console.log(
        `[Nitro] Successfully copied dghs-imgutils-rs runtime files to ${dghsOutputPath}`,
      );

      // Copy ffmpeg binary for bundled ffmpeg-static
      const ffmpegLocalPath = path.resolve(__dirname, "node_modules/ffmpeg-static/ffmpeg");
      const ffmpegRootPath = path.resolve(__dirname, "../../node_modules/ffmpeg-static/ffmpeg");
      const ffmpegSource = fs.existsSync(ffmpegLocalPath) ? ffmpegLocalPath : ffmpegRootPath;
      const ffmpegDest = path.join(libsDir, "ffmpeg");
      if (fs.existsSync(ffmpegSource)) {
        fs.copyFileSync(ffmpegSource, ffmpegDest);
        fs.chmodSync(ffmpegDest, 0o755);
        console.log(`[Nitro] Successfully copied ffmpeg to ${ffmpegDest}`);
      } else {
        console.warn(`[Nitro] Warning: ffmpeg binary not found at ${ffmpegSource}`);
      }
    },
  },
});
