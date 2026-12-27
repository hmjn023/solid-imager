import { createUserService } from "@solid-imager/application/users";
import { UserRepository } from "@solid-imager/backend/db/repositories";

export const UserService = createUserService(UserRepository);
