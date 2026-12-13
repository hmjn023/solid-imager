import { randomUUID } from "node:crypto";
import {
	readlinkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	realpathSync,
	renameSync,
	rmdirSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

function hasCode(error: unknown, code: string) {
	return error instanceof Error && "code" in error && error.code === code;
}

// A PID from another namespace cannot be checked with kill(0).
function pidNamespace() {
	if (process.platform !== "linux") return "local";
	try {
		return readlinkSync("/proc/self/ns/pid").replace(/[^0-9]/g, "");
	} catch {
		return "unknown";
	}
}

function ownerExited(marker: string) {
	const match = /^([1-9]\d*)-([a-z0-9]+)-[a-f0-9-]+$/.exec(marker);
	if (!match || match[2] === "unknown" || match[2] !== pidNamespace())
		return false;
	try {
		process.kill(Number(match[1]), 0);
		return false;
	} catch (error) {
		return hasCode(error, "ESRCH");
	}
}

// A stale contender can only remove the unique marker it observed. A newer
// owner's non-empty directory cannot be removed by rmdir or replaced by rename.
function removeOwner(directory: string, marker: string) {
	try {
		unlinkSync(join(directory, marker));
	} catch (error) {
		if (hasCode(error, "ENOENT")) return;
		throw error;
	}
	try {
		rmdirSync(directory);
	} catch (error) {
		if (!hasCode(error, "ENOTEMPTY") && !hasCode(error, "ENOENT")) throw error;
	}
}

/** PGlite must be the only PostgreSQL instance using a local data directory. */
export function lockPgliteDirectory(path: string) {
	mkdirSync(path, { recursive: true, mode: 0o700 });
	const directory = realpathSync(path);
	// A bind mount can expose the data directory without exposing its parent.
	const lock = join(directory, ".solid-imager-lock");
	const marker = process.pid + "-" + pidNamespace() + "-" + randomUUID();
	const pending = mkdtempSync(lock + "-");
	writeFileSync(join(pending, marker), "");
	try {
		for (;;) {
			try {
				renameSync(pending, lock);
				break;
			} catch (error) {
				if (
					!["EEXIST", "ENOTEMPTY", "EPERM", "EACCES"].some((code) =>
						hasCode(error, code),
					)
				)
					throw error;
				let owners: string[];
				try {
					owners = readdirSync(lock);
				} catch (readError) {
					if (
						hasCode(readError, "ENOENT") &&
						!hasCode(error, "EACCES") &&
						!hasCode(error, "EPERM")
					)
						continue;
					throw readError;
				}
				if (owners.length === 1 && ownerExited(owners[0])) {
					removeOwner(lock, owners[0]);
					continue;
				}
				throw new Error(
					"PGlite directory already in use: " +
						directory +
						" (owner " +
						owners.join(", ") +
						"). Stop the server, Studio and other database tools before opening or migrating it.",
				);
			}
		}
	} catch (error) {
		removeOwner(pending, marker);
		throw error;
	}
	const release = () => {
		process.off("exit", release);
		removeOwner(lock, marker);
	};
	process.once("exit", release);
	return release;
}
