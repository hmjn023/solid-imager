-- Keep accepted work across crash recovery and PGlite data-directory exports.
ALTER TABLE "jobs" SET LOGGED;
