import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";

/**
 * Phase 13 — OpenNext for Cloudflare Workers. The site is fully static between builds (the catalogue is a build-time
 * snapshot, no ISR), so prerendered pages are served from the Worker's static assets: no R2, KV or D1 is needed.
 * A catalogue change triggers a new build (catalogo → Workers Builds deploy hook), never a runtime revalidation.
 */
export default defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
  enableCacheInterception: true,
});
