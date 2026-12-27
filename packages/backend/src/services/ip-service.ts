import { createIpService } from "@solid-imager/application/ips";
import { IpRepository } from "../db/repositories";

export const IpService = createIpService(IpRepository);
