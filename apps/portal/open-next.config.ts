// Cloudflare build of the staff workspace (M12). Every page reads live data, so no incremental cache is configured.
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

const config = defineCloudflareConfig();
// Webpack, as in CI: it bundles the shared code imported from apps/mobile, outside this app's folder.
config.buildCommand = "npx next build --webpack";

export default config;
