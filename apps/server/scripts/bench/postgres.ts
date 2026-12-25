import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";
import { migrate } from "drizzle-orm/bun-sql/migrator";
import { relations, type DrizzleExecutor } from "@solid-imager/db";
import { freePort } from "./server";

// Use only the cluster created here. Never migrate or seed a configured server.
export async function localPostgres(
	dir: string,
	run: (
		db: DrizzleExecutor,
		version: string,
		connection: { port: string; password: string },
	) => Promise<void>,
) {
	const port = freePort();
	const path = join(dir, "pgdata");
	const password = randomUUID();
	const passwordFile = join(dir, "password");
	await writeFile(passwordFile, password + "\n", { mode: 0o600 });
	const command = (name: string, ...args: string[]) =>
		execFileSync(name, args, { timeout: 60000, encoding: "utf8" });
	command(
		"initdb",
		"-D",
		path,
		"-U",
		"postgres",
		"--auth=scram-sha-256",
		"--pwfile=" + passwordFile,
		"--locale=C",
		"-E",
		"UTF8",
	);
	const prefix = process.env.TEST_PGVECTOR_PREFIX;
	if (prefix && !/^\/[\w./-]+$/.test(prefix))
		throw Error("Invalid TEST_PGVECTOR_PREFIX");
	await appendFile(
		join(path, "postgresql.conf"),
		`\nlisten_addresses='127.0.0.1'
port=${port}
unix_socket_directories=''
${
	prefix
		? `extension_control_path='${prefix}/share/postgresql:$system'
dynamic_library_path='${prefix}/lib/postgresql:$libdir'`
		: ""
}\n`,
	);
	const control = (...args: string[]) =>
		command("pg_ctl", "-D", path, "-w", "-t", "30", ...args);
	control("start", "-l", join(dir, "postgres.log"));
	try {
		const client = new SQL({
			adapter: "postgres",
			hostname: "127.0.0.1",
			port: Number(port),
			username: "postgres",
			database: "postgres",
			password,
			max: 1,
		});
		try {
			const [cluster] = await client<
				{ data_directory: string }[]
			>`show data_directory`;
			if (cluster.data_directory !== path)
				throw Error("Wrong PostgreSQL cluster");
			const db = drizzle({ client, relations, jit: true });
			await migrate(db, {
				migrationsFolder: join(import.meta.dir, "../../drizzle"),
			});
			const [version] = await client<
				{ version: string }[]
			>`select current_setting('server_version') || ' pgvector ' || extversion as version from pg_extension where extname='vector'`;
			await run(db, version.version, { port, password });
		} finally {
			await client.close();
		}
	} finally {
		control("stop", "-m", "fast");
	}
}
