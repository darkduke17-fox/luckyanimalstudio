// Import the R2 type as a module so Workers globals do not override the browser DOM.
type R2Bucket = import('@cloudflare/workers-types/index').R2Bucket;

declare module 'cloudflare:workers' {
  export const env: Cloudflare.Env;
}
