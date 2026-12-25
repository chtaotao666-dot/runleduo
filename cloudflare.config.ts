import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/cloudflare/worker.js" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "runledo-foods-website",
    compatibilityDate: "2026-12-25",
    entrypoint,
    assets: {
      htmlHandling: "auto-trailing-slash",
      runWorkerFirst: true
    },
    env: {
      ASSETS: bindings.assets(),
      CMS_DB: bindings.d1({ name: "runledo-content" }),
      UPLOADS: bindings.kv({ id: "c303a91b20824db882bd34ad7b792737" }),
      EMAIL: bindings.sendEmail({
        destinationAddress: "sale1@runledo.com",
        allowedSenderAddresses: ["leads@sushiingredients.com"]
      }),
      ADMIN_PASSWORD: bindings.secret(),
      SESSION_SECRET: bindings.secret(),
      CMS_EXPORT_SECRET: bindings.secret()
    },
    observability: {
      enabled: true,
      traces: { enabled: true }
    }
  }
});
