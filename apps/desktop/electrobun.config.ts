const cef =
	process.platform === "linux" && process.env.SOLID_IMAGER_CEF !== "0";

export default {
	app: {
		name: "SolidImagerProbe",
		identifier: "dev.solid-imager.probe",
		version: "0.0.1",
	},
	runtime: { exitOnLastWindowClosed: false },
	build: {
		...(cef && {
			buildFolder: "build/cef",
			artifactFolder: "artifacts-cef",
			linux: {
				bundleCEF: true,
				defaultRenderer: "cef",
				chromiumFlags: {
					"disable-smooth-scrolling": true,
					// Electrobun 2.0.8's helper checks the pre-fork stack guard on
					// return from CefExecuteProcess. Start each helper via exec.
					"no-zygote": true,
				},
			},
		}),
		mainProcess: "bun",
		bun: {
			entrypoint: "src/main.ts",
			define: {
				"process.env.NODE_ENV": JSON.stringify("production"),
				"process.env.SOLID_IMAGER_CEF": JSON.stringify(cef ? "1" : "0"),
			},
			external: [
				"sharp",
				"@electric-sql/pglite",
				"@electric-sql/pglite/*",
				"@electric-sql/pglite-pgvector",
			],
		},
		views: { mainview: { entrypoint: "src/view.ts" } },
		copy: {
			".runtime/spa/electrobun.html": "views/mainview/index.html",
			".runtime/spa/assets": "views/mainview/assets",
			".runtime/node_modules": "node_modules",
			".runtime/drizzle": "drizzle",
			".runtime/inference-worker.cjs": "bun/inference-worker.cjs",
			".runtime/_libs": "bun/_libs",
		},
	},
};
