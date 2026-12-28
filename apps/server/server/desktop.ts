// Electrobun owns the authenticated listener. Retain Nitro's static asset
// handler, SSR, API routes and bootstrap plugin without a second public port.
import "#nitro/virtual/polyfills";
import { useNitroApp } from "nitro/app";

export const fetch = useNitroApp().fetch;
export { closeServer } from "../src/infrastructure/bootstrap";
export { hasPendingModelWork } from "@solid-imager/backend/jobs/model-usage";
export { configureVideoTools } from "@solid-imager/backend/utils/ffmpeg";
