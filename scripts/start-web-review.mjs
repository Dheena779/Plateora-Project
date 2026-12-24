import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { preview } from 'vite';
import { resolveWebTarget, workspaceOrigin } from './web-target.mjs';

export async function startWebReview({ port = 4174, assetsDir = resolve('dist'), env = process.env } = {}) {
  const excludeOrigin = port === 0 ? undefined : `http://127.0.0.1:${port}`;
  const upstream = await resolveWebTarget({ env, excludeOrigin });
  const backend = new URL(workspaceOrigin(upstream.origin));

  if (backend.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(backend.hostname)) {
    throw new Error('Web review requires a local Plateora service. Publish to your hosted workspace through its deployment.');
  }

  return preview({
    configFile: false,
    build: { outDir: assetsDir },
    preview: {
      host: '127.0.0.1',
      port,
      strictPort: true,
      cors: false,
      headers: { 'Cache-Control': 'no-cache' },
      proxy: {
        '^/api(?:/|$)': { target: backend.origin, changeOrigin: false },
      },
    },
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const server = await startWebReview();
    server.printUrls();
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
  } catch (error) {
    console.error(`Could not open Plateora web review. ${error.message}`);
    process.exitCode = 1;
  }
}
