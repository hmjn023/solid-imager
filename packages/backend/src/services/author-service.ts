import { DrizzleTransactionManager } from "../db/transaction-manager";
import { createAuthorService } from "@solid-imager/application/authors";
import { AuthorRepository } from "../db/repositories";

export const AuthorService = createAuthorService(
	AuthorRepository,
	DrizzleTransactionManager,
);
