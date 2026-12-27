import { createCollectionService } from "@solid-imager/application/collections";
import { CollectionRepository } from "@solid-imager/backend/db/repositories";

export const CollectionService = createCollectionService(CollectionRepository);
