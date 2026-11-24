import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import pkg from '../package.json' with { type: 'json' }

// 使用 DSH 的 ModuleLoader 工厂格式，保留宿主与浏览器两个入口。
await build({
  absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
  entryPoints: ['src/client.js'],
  outfile: 'dist/client.js',
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  banner: { js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => { const module = { exports: {} };` },
  footer: { js: 'return module.exports; } });' },
})
