import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import pkg from '../package.json' with { type: 'json' }

const root = fileURLToPath(new URL('..', import.meta.url))
const sidebar = '@deepseek-ai/dsh-client-ui-sidebar-terminal'
const client = '.runtime/sidebar/src/client'
// 仅在构建目录中给锁定的上游终端正文应用外观补丁。标签、命令、终端进程仍由 DSH 管理。
await cp(join(root, 'node_modules', sidebar, 'src/client'), join(root, client), { recursive: true })
execFileSync('git', ['apply', '--no-index', '-p4', '--directory=.runtime/sidebar',
  '--include=' + client + '/*', 'patches/dsh-terminal-profile.patch'], { cwd: root })

const result = await build({
  absWorkingDir: root,
  entryPoints: ['src/client.js'],
  outfile: 'dist/client.js',
  bundle: true, jsx: 'automatic', write: false,
  platform: 'browser', format: 'cjs',
  alias: { 'terminal-body': resolve(root, client, 'terminal.tsx') },
  external: pkg.dsh.client.external,
  banner: { js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => { const module = { exports: {} };` },
  footer: { js: 'return module.exports; }' },
})
const [js, css] = ['js', 'css'].map(ext => result.outputFiles.find(file => file.path.endsWith('.' + ext)).text)
await mkdir(join(root, 'dist'), { recursive: true })
await writeFile(join(root, 'dist/client.js'), js + `,meta:()=>({stylesheets:{'client.css':{text:()=>${JSON.stringify(css)}}}})});\n`)
const notices = await Promise.all([sidebar, '@xterm/xterm', '@xterm/addon-fit'].map(async name =>
  name + '\n' + await readFile(join(root, 'node_modules', name, 'LICENSE'), 'utf8')))
await writeFile(join(root, 'dist/THIRD-PARTY-LICENSES.txt'), notices.join('\n'))
