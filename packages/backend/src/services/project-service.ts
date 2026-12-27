import { createProjectService } from "@solid-imager/application/projects";
import { ProjectRepository } from "../db/repositories";

export const ProjectService = createProjectService(ProjectRepository);
