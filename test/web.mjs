import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { createWindowsTerminalReader, parseWindowsTerminal } from '../src/windows-terminal.js'
import { startWindowsEdge } from './windows-edge.mjs'
import pkg from '../package.json' with { type: 'json' }

const root = fileURLToPath(new URL('..', import.meta.url))
const runtime = join(root, '.runtime')
const dsh = process.env.DSH_TEST_BIN ?? 'dsh'
const ordinary = ['black', 'red', 'green', 'yellow', 'blue', 'purple', 'cyan', 'white']
const windowsColors = [...ordinary, ...ordinary.map(color => 'bright' + color[0].toUpperCase() + color.slice(1))]
const xtermColors = windowsColors.map(color => color.replace('Purple', 'Magenta').replace('purple', 'magenta'))
const rgb = hex => 'rgb(' + hex.slice(1).match(/../g).map(byte => parseInt(byte, 16)).join(', ') + ')'

// 默认只使用隔离样例。指定配置时仍可用本机字体与配色的副本验收。
const profile = process.env.DSH_TEST_SETTINGS
  ? await createWindowsTerminalReader()(process.env.DSH_TEST_SETTINGS)
  : parseWindowsTerminal(JSON.stringify({
    profiles: [{ name: 'Fixture WSL', source: 'Windows.Terminal.Wsl', colorScheme: 'Tango Dark',
      font: { face: process.env.DSH_TEST_FONT_FAMILY ?? 'DejaVu Sans Mono for Powerline' } }],
  }))
const { ansi, background, foreground, fontFamily } = profile
const settings = {
  defaultProfile: '{arch}',
  profiles: { list: [{ guid: '{arch}', name: profile.profile, source: 'Windows.Terminal.Wsl', font: { face: fontFamily }, colorScheme: 'Fixture' }] },
  schemes: [{ name: 'Fixture', background, foreground, ...Object.fromEntries(ansi.map((color, index) => [windowsColors[index], color])) }],
}
await mkdir(runtime, { recursive: true })
// Playwright 在启动浏览器之前使用测试进程的临时目录创建独立的浏览器配置。
process.env.TMPDIR = runtime
const home = await mkdtemp(join(runtime, 'web-'))
const tmp = join(home, 'tmp')
const fixture = join(home, 'settings.json')
const workspace = join(home, 'workspace')
const patch = join(home, 'profiles/web/cordis.patch.yml')
const logs = []
let host, browser, page, edge
const model = createServer((request, response) => {
  request.resume()
  request.once('end', () => {
    const message = { id: 'msg_fixture', type: 'message', role: 'assistant', model: 'deepseek-v4-flash', content: [], stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 } }
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end([
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Fixture response.' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ].map(event => 'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n').join(''))
  })
}).listen(0, '127.0.0.1')

async function updateConfig(disabled) {
  await writeFile(patch + '.new', '- id: dsh-terminal-sync\n  disabled: ' + disabled + '\n  config:\n    settingsPath: ' + JSON.stringify(fixture) + '\n')
  await rename(patch + '.new', patch)
}

async function waitForBackground(color) {
  await page.waitForFunction(expected => {
    const element = document.querySelector('[data-sidebar-terminal] .xterm')
    return element && [element.closest('[data-sidebar-terminal]'), element.parentElement, element.querySelector('.xterm-viewport')]
      .every(node => getComputedStyle(node).backgroundColor === expected)
  }, rgb(color))
}

async function terminalState(output = '') {
  return page.evaluate(async ({ output, xtermColors }) => {
    const element = document.querySelector('[data-sidebar-terminal] .xterm')
    const screen = element.parentElement
    // 仅验收读取原生渲染器的选项，插件本身通过公开的主题接口工作。
    for (let fiber = screen[Object.keys(screen).find(key => key.startsWith('__reactFiber$'))]; fiber; fiber = fiber.return) {
      for (let hook = fiber.memoizedState; hook; hook = hook.next) {
        const term = hook.memoizedState?.current
        if (term?.element !== element || !term.options?.fontFamily) continue
        if (output) {
          await new Promise(resolve => term.write(output, resolve))
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        }
        return {
          selection: term.getSelection(),
          font: term.options.fontFamily, background: term.options.theme?.background, foreground: term.options.theme?.foreground,
          ansi: xtermColors.map(color => term.options.theme?.[color]),
          rendered: [...element.querySelectorAll('.xterm-rows span')].filter(node => /^C\d\d$/u.test(node.textContent))
            .map(node => [Number(node.textContent.slice(1)), getComputedStyle(node).backgroundColor]),
        }
      }
    }
    throw new Error('找不到原生终端渲染器')
  }, { output, xtermColors })
}

try {
  await once(model, 'listening')
  await Promise.all([mkdir(tmp), mkdir(workspace), mkdir(join(home, 'storages')), writeFile(fixture, JSON.stringify(settings))])
  const now = new Date().toISOString()
  const id = '9af912a5-d717-4c7a-9eca-d9e149963d7b'
  await writeFile(join(home, 'storages/workspace.json'), JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, workspaceIds: [id], archivedSessionIds: [], pinnedSessionIds: [], defaultWorkspaceId: id },
    tables: { workspaces: { [id]: { path: workspace, title: 'Terminal Fixture', sessionIds: [], createdAt: now, updatedAt: now } } },
  }))
  const env = { PATH: process.env.PATH, HOME: home, SHELL: '/bin/bash', LANG: 'C.UTF-8',
    DSH_HOME: home, TMPDIR: tmp, npm_config_cache: join(runtime, 'npm-cache'),
    DEEPSEEK_API_KEY: 'terminal-sync-fixture', DEEPSEEK_BASE_URL: 'http://127.0.0.1:' + model.address().port }
  const pack = join(root, 'artifacts', pkg.name + '-' + pkg.version + '.tgz')
  await promisify(execFile)(dsh, ['plugin', '--profile', 'web', 'add', pack, '--store-dir', join(runtime, 'pnpm-store')], { env, timeout: 90_000 })
  await updateConfig(false)
  host = spawn(dsh, ['web', '--port', '0', '--no-open'], { cwd: workspace, env, stdio: ['ignore', 'pipe', 'pipe'] })
  const ready = new Promise((resolve, reject) => {
    createInterface({ input: host.stdout }).on('line', line => {
      if (line.startsWith('dsh web: ')) resolve(line.slice('dsh web: '.length))
      else logs.push(line)
    })
    createInterface({ input: host.stderr }).on('line', line => logs.push(line))
    host.once('error', reject)
    host.once('exit', code => reject(new Error('DSH 启动失败，exit=' + code)))
  })
  const url = await Promise.race([ready, setTimeout(25_000, undefined, { ref: false }).then(() => { throw new Error('DSH 启动超时') })])
  const origin = new URL(url).origin
  assert.equal((await fetch(origin + '/api/terminal-sync/profile')).status, 401)
  if (process.env.DSH_TEST_EDGE) edge = await startWindowsEdge(process.env.DSH_TEST_EDGE, join(tmp, 'edge'))
  browser = edge?.browser ?? await chromium.launch({ executablePath: process.env.DSH_TEST_CHROMIUM, env })
  page = await browser.newPage({ locale: 'en-US', viewport: { width: 1450, height: 960 }, colorScheme: 'light' })
  page.setDefaultTimeout(13_000)
  page.on('pageerror', error => logs.push(error.message))
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  assert.equal((await page.goto(url)).status(), 200)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  assert.deepEqual(await page.evaluate(async () => (await fetch('/api/terminal-sync/profile')).json()), profile)
  await page.getByText('Terminal Fixture', { exact: true }).first().click()
  const input = page.locator('textarea:visible, [contenteditable=true]:visible').last()
  await input.fill('Open a terminal appearance fixture.')
  await input.press('Enter')
  await page.getByRole('paragraph').filter({ hasText: /^Fixture response\.$/u }).waitFor()
  const sidebar = page.getByRole('button', { name: 'Open right sidebar', exact: true })
  if (await sidebar.isVisible()) await sidebar.click()
  await page.getByRole('button', { name: /^New terminal/ }).first().click()
  await waitForBackground(background)
  let state = await terminalState()
  assert(state.font.includes(fontFamily))
  assert.equal(state.background, rgb(background))
  assert.equal(state.foreground, rgb(foreground))
  assert.deepEqual(state.ansi, ansi)
  // 通过实际 PTY 回显命令结果。桌面端的“编辑 → 全选”应选中终端，不向 shell 注入按键。
  const screen = page.locator('[data-sidebar-terminal] .xterm')
  // 配色应用时 PTY 可能还未连接，xterm 在收到可写快照后才解除只读。
  const keyboard = screen.locator('textarea:not([readonly])')
  await keyboard.focus()
  await page.keyboard.type("printf 'PTY-%s\\n' ready")
  await page.keyboard.press('Enter')
  await screen.getByText('PTY-ready', { exact: true }).waitFor()
  await page.keyboard.type("printf 'IME-%s\\n' ")
  await keyboard.evaluate(node => {
    if (node.matches('[data-terminal-input]')) node.dispatchEvent(new Event('dsh-terminal-select-all'))
  })
  assert.match((await terminalState()).selection, /PTY-ready/u)
  // 模拟合成键后延迟到达的提交。若全选向 shell 发送了 Ctrl+A，提交的文字会落在行首。
  await keyboard.evaluate(async node => {
    const key = { key: 'Process', keyCode: 229, bubbles: true }
    node.dispatchEvent(new KeyboardEvent('keydown', key))
    await new Promise(resolve => setTimeout(resolve, 0))
    node.dispatchEvent(new InputEvent('input', { data: '中文', inputType: 'insertText', bubbles: true }))
    node.dispatchEvent(new KeyboardEvent('keyup', key))
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  await page.keyboard.press('Enter')
  await screen.locator('.xterm-rows > div').filter({ hasText: /^IME-中文\s*$/u }).waitFor()
  if (edge || process.env.DSH_TEST_FONT) {
    if (!edge) {
      const bytes = [...await readFile(process.env.DSH_TEST_FONT)]
      await page.evaluate(async ({ fontFamily, bytes }) => {
        document.fonts.add(await new FontFace(fontFamily, new Uint8Array(bytes)).load())
      }, { fontFamily, bytes })
    }
    await terminalState('\r\n\uE0B0 \uE0B1\r\n')
    await page.waitForFunction(() => {
      const glyph = [...document.querySelectorAll('.xterm-rows span')].find(element => element.textContent.includes('\uE0B0'))
      if (!glyph) return false
      glyph.setAttribute('data-font-probe', '')
      return true
    })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    const { root } = await cdp.send('DOM.getDocument')
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-font-probe]' })
    assert(nodeId, '未找到 Powerline 字符')
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
    assert(fonts.some(font => font.familyName === fontFamily), 'Powerline 未使用同步字体')
    await cdp.detach()
  }
  const sample = ansi.map((_, index) => '\x1b[48;5;' + index + 'mC' + String(index).padStart(2, '0') + '\x1b[0m '
    + (index === 7 ? '\r\n' : '')).join('')
  state = await terminalState('\r\n' + sample + '\r\n')
  assert.equal(state.rendered.length, 16)
  for (const [index, actual] of state.rendered) assert.equal(actual, rgb(ansi[index]))
  await terminalState('\x1b]4;1;#abcdef\x07')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.locator('body[data-ds-dark-theme]').waitFor()
  await waitForBackground(background)
  assert((await terminalState()).font.includes(fontFamily))
  settings.schemes[0].red = '#a11223'
  settings.schemes[0].background = '#182638'
  await writeFile(fixture, JSON.stringify(settings))
  await waitForBackground('#182638')
  assert.equal((await terminalState()).ansi[1], '#abcdef')
  assert.equal((await terminalState('\x1b]104;1\x07')).ansi[1], '#a11223')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.locator('body:not([data-ds-dark-theme])').waitFor()
  await waitForBackground('#182638')
  await screen.getByText('PTY-ready', { exact: true }).waitFor()
  await page.reload()
  await waitForBackground('#182638')
  assert.equal((await terminalState()).ansi[1], '#a11223')
  await updateConfig(true)
  await page.waitForFunction(() => {
    const screen = document.querySelector('[data-sidebar-terminal] .xterm')?.parentElement
    return screen && getComputedStyle(screen).backgroundColor === 'rgb(255, 255, 255)'
  })
  state = await terminalState()
  assert.equal(state.ansi[1], undefined)
  assert(!state.font.includes(fontFamily))
  // 切换正文渲染组件不应关闭原生终端。重新启用时已有标签也应采用同步外观。
  await screen.getByText('PTY-ready', { exact: true }).waitFor()
  await updateConfig(false)
  await waitForBackground('#182638')
  await screen.getByText('PTY-ready', { exact: true }).waitFor()
  assert.equal((await terminalState()).ansi[1], '#a11223')
  console.log('通过：认证、PTY 输入、全选、输入法提交、字体、背景、16 色实际渲染、主题切换、热更新、OSC 重置、重连和重复启停')
} catch (error) {
  console.error(logs.slice(-20).map(line => line.replace(/token=[^\s&#]+/g, 'token=[redacted]')).join('\n'))
  if (page) console.error(await page.getByRole('button').allTextContents().then(labels => labels.filter(Boolean).slice(0, 35)).catch(() => []))
  throw error
} finally {
  await browser?.close()
  await edge?.close()
  if (host?.exitCode === null) {
    host.kill()
    await once(host, 'exit')
  }
  model.close()
  await rm(home, { recursive: true, force: true })
}
