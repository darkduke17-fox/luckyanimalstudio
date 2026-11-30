// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

// https://astro.build/config
export default defineConfig({
  site: 'https://www.luckyanimal.workers.dev',
  output: 'server',
  session: false,
  // Catalog APIs authorize first, then check the origin for every write.
  security: { checkOrigin: false },
  adapter: cloudflare({
    imageService: 'passthrough',
    prerenderEnvironment: 'node',
  }),
});
