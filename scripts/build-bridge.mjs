import { execFileSync, spawnSync } from 'node:child_process'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build as buildHost } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))
const runtime = join(root, '.runtime')
const tag = 'dsh-v0.4.0-rc.1'
// 源码和上次应用的补丁按上游标签配对，切换基线时不改动已有检出。
const upstream = join(runtime, tag)
const url = 'https://github.com/deepseek-ai/deepseek-harness.git'
const patch = join(root, 'patches/dsh-terminal-profile.patch')
const appliedPatch = join(runtime, tag + '.patch')
const destination = join(root, 'dist/bridge')
const io = { stdio: 'inherit' }

await mkdir(runtime, { recursive: true })
const sha = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: upstream, encoding: 'utf8' })
if (sha.status !== 0 || sha.stdout.trim() !== upstream) {
  execFileSync('git', ['clone', '--depth', '1', '--single-branch', '--branch', tag, url, upstream], io)
}
const git = (...args) => execFileSync('git', args, { cwd: upstream, encoding: 'utf8' }).trim()
if (git('rev-parse', 'HEAD') !== git('rev-parse', tag + '^{commit}')) {
  throw new Error('构建目录须检出上游 ' + tag)
}
const canReverse = filename => spawnSync('git', ['apply', '--check', '--reverse', filename], { cwd: upstream }).status === 0
if (!canReverse(patch)) {
  if (canReverse(appliedPatch)) git('apply', '--reverse', appliedPatch)
  execFileSync('git', ['apply', patch], { cwd: upstream, ...io })
}
await cp(patch, appliedPatch)

const require = createRequire(join(upstream, 'package.json'))
try {
  require.resolve('tsdown')
} catch {
  const npm = process.env.npm_execpath
  // DSH 客户端依赖由宿主提供，构建只需根工具链和终端包自身的依赖。
  const args = [
    'exec', '--yes', '--package', 'pnpm@11.28.5', '--', 'pnpm',
    '--filter', '@deepseek-ai/dsh-root', '--filter', '@deepseek-ai/dsh-client-ui-sidebar-terminal',
    'install', '--frozen-lockfile', '--ignore-scripts', '--store-dir', join(runtime, 'pnpm-store'),
  ]
  execFileSync(npm ? process.execPath : 'npm', npm ? [npm, ...args] : args, {
    cwd: upstream, ...io,
    env: { ...process.env, npm_config_cache: join(runtime, 'npm-cache'), XDG_CACHE_HOME: join(runtime, 'cache') },
  })
}

const directory = join(upstream, 'packages/client/ui-sidebar-terminal')
const { default: upstreamConfig } = await import(pathToFileURL(join(directory, 'tsdown.config.ts')))
const { build: buildClient } = await import(pathToFileURL(require.resolve('tsdown')))
const browser = upstreamConfig({}).find(config => config.name?.endsWith('/client'))
if (!browser) throw new Error('上游终端包缺少浏览器构建配置')
await mkdir(join(destination, 'lib'), { recursive: true })
await buildClient({ ...browser, cwd: directory, config: false, outDir: join(destination, 'lib') })
await buildHost({ entryPoints: [join(directory, 'src/index.ts')], outfile: join(destination, 'lib/index.js'),
  platform: 'node', format: 'esm' })
const { name, version, dsh } = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))
await writeFile(join(destination, 'package.json'), JSON.stringify({
  name, version, dsh, license: 'MIT', type: 'module', exports: { '.': './lib/index.js', './client': './lib/client.js' },
}, null, 2) + '\n')
await cp(join(upstream, 'LICENSE'), join(destination, 'LICENSE'))
await cp(join(upstream, 'THIRD_PARTY_NOTICES.md'), join(destination, 'THIRD_PARTY_NOTICES.md'))
