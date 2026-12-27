import { createTagService } from "@solid-imager/application/tags";
import { TagRepository } from "../db/repositories";

export const TagService = createTagService(TagRepository);
