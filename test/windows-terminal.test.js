import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { createWindowsTerminalSettingsReader, parseWindowsTerminal } from 'dsh-terminal-sync/windows-terminal'

const tango = {
  name: 'Tango fixture', foreground: '#D3D7CF', background: '#353945',
  black: '#2E3436', red: '#CC0000', green: '#4E9A06', yellow: '#C4A000',
  blue: '#3465A4', purple: '#75507B', cyan: '#06989A', white: '#D3D7CF',
  brightBlack: '#555753', brightRed: '#EF2929', brightGreen: '#8AE234', brightYellow: '#FCE94F',
  brightBlue: '#729FCF', brightPurple: '#AD7FA8', brightCyan: '#34E2E2', brightWhite: '#EEEEEC',
}
const arch = { guid: '{arch}', name: 'ArchWSL', source: 'Windows.Terminal.Wsl' }
const ubuntu = { guid: '{ubuntu}', name: 'Ubuntu', source: 'Microsoft.WSL' }
const powershell = { guid: '{ps}', name: 'PowerShell' }

test('同一次读取可解析多个 profile，文件替换后旧快照仍保留原配色', async t => {
  await mkdir('.runtime', { recursive: true })
  const directory = await mkdtemp('.runtime/settings-')
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, 'settings.json')
  const read = createWindowsTerminalSettingsReader()
  await writeFile(file, settings([arch, { ...powershell, background: '#456' }], arch.guid))
  const source = await read(file)
  await writeFile(file, settings([arch, { ...powershell, background: '#123' }], arch.guid))
  assert.equal((await source.appearance(source.settings.defaultProfile)).profile, arch.name)
  assert.equal((await source.appearance(powershell.guid)).background, '#445566')
  assert.equal((await (await read(file)).appearance(powershell.name)).background, '#112233')
})
const settings = (list, defaultProfile, defaults = {}) => JSON.stringify({
  defaultProfile,
  profiles: { defaults: { font: { face: 'DejaVu Sans Mono for Powerline' }, colorScheme: tango.name, ...defaults }, list },
  schemes: [tango],
})

test('继承默认字体、覆盖背景，并按 ANSI 索引顺序读取 16 色', () => {
  const source = settings([{ ...arch, font: { size: 14 }, background: '#123' }, powershell], arch.guid)
  assert.deepEqual(parseWindowsTerminal('\uFEFF// comment\n' + source.slice(0, -1) + ',}'), {
    profile: 'ArchWSL', fontFamily: 'DejaVu Sans Mono for Powerline',
    foreground: '#d3d7cf', background: '#112233',
    ansi: ['#2e3436', '#cc0000', '#4e9a06', '#c4a000', '#3465a4', '#75507b', '#06989a', '#d3d7cf',
      '#555753', '#ef2929', '#8ae234', '#fce94f', '#729fcf', '#ad7fa8', '#34e2e2', '#eeeeec'],
  })
})

test('默认不是 WSL 时选择唯一候选，多个候选时支持按名称或 GUID 选择', () => {
  assert.equal(parseWindowsTerminal(settings([powershell, arch], powershell.guid)).profile, 'ArchWSL')
  const source = settings([powershell, arch, ubuntu], powershell.guid)
  assert.throws(() => parseWindowsTerminal(source), /ArchWSL.*Ubuntu/)
  assert.equal(parseWindowsTerminal(source, '{UBUNTU}').profile, 'Ubuntu')
  assert.equal(parseWindowsTerminal(source, 'ArchWSL').profile, 'ArchWSL')
  assert.equal(parseWindowsTerminal(settings([powershell, arch, ubuntu], 'ArchWSL')).profile, 'ArchWSL')
})

test('识别内置调色板和旧版字体字段', () => {
  const source = settings([{ ...arch, fontFace: 'Fira Code', colorScheme: 'Campbell' }], arch.guid)
  const profile = parseWindowsTerminal(source)
  assert.equal(profile.fontFamily, 'Fira Code')
  assert.equal(profile.background, '#0c0c0c')
  assert.equal(profile.ansi.length, 16)
  assert.equal(profile.ansi[12], '#3b78ff')
})

test('报告截断文件和找不到的方案', () => {
  assert.throws(() => parseWindowsTerminal('{ "profiles":'), /settings\.json/)
  assert.throws(() => parseWindowsTerminal(settings([{ ...arch, colorScheme: 'Removed scheme' }], arch.guid)), /Removed scheme/)
})

test('按明暗模式分别继承配色，应用未指定主题时使用 Windows Terminal 的默认深色', () => {
  const config = settings([{ ...arch, colorScheme: { light: 'One Half Light' } }], arch.guid,
    { colorScheme: { dark: tango.name } })
  assert.equal(parseWindowsTerminal(config, '', 'light').background, '#353945')
  const followsSystem = JSON.stringify({ ...JSON.parse(config), theme: 'system' })
  assert.equal(parseWindowsTerminal(followsSystem, '', 'light').background, '#fafafa')
  assert.equal(parseWindowsTerminal(followsSystem, '', 'dark').background, '#353945')
})
