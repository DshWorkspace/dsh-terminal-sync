import { execFile } from 'node:child_process'
import { readFile, access } from 'node:fs/promises'
import { release } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import jsonc from 'jsonc-parser'
import builtInSchemes from './windows-terminal-schemes.json' with { type: 'json' }
import { colorPattern } from './protocol.js'

const run = promisify(execFile)
const windowsSystem = '/mnt/c/Windows/System32'
const settingsLocations = [
  ['Packages', 'Microsoft.WindowsTerminal_8wekyb3d8bbwe', 'LocalState', 'settings.json'],
  ['Packages', 'Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe', 'LocalState', 'settings.json'],
  ['Microsoft', 'Windows Terminal', 'settings.json'],
]
const ansiKeys = [
  'black', 'red', 'green', 'yellow', 'blue', 'purple', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightPurple', 'brightCyan', 'brightWhite',
]

function matchesProfile(profile, id) {
  return typeof id === 'string' && (profile.name === id || profile.guid?.toLowerCase() === id.toLowerCase())
}

function selectProfile(list, defaultProfile, requested) {
  if (requested) {
    const selected = list.filter(profile => matchesProfile(profile, requested))
    if (selected.length === 1) return selected[0]
    throw new Error(`无法唯一定位 Windows Terminal profile「${requested}」`)
  }
  const candidates = list.filter(profile => !profile.hidden
    && (['Windows.Terminal.Wsl', 'Microsoft.WSL'].includes(profile.source) || /(?:^|[\\/"\s])wsl(?:\.exe)?(?:["\s]|$)/iu.test(profile.commandline ?? '')))
  const preferred = candidates.find(profile => matchesProfile(profile, defaultProfile))
  if (preferred || candidates.length === 1) return preferred ?? candidates[0]
  if (candidates.length) throw new Error(`检测到多个 WSL profile，请指定其中一个：${candidates.map(profile => profile.name ?? profile.guid).join('、')}`)
  throw new Error('Windows Terminal 配置中未找到 WSL profile')
}

function color(value, key) {
  if (typeof value !== 'string') throw new Error(`配色缺少 ${key}`)
  if (colorPattern.test(value)) return value.toLowerCase()
  if (/^#[\da-f]{3}$/iu.test(value)) return '#' + [...value.slice(1).toLowerCase()].map(digit => digit.repeat(2)).join('')
  throw new Error(`配色中 ${key} 的值不可用`)
}

function parseSettings(text) {
  const errors = []
  const settings = jsonc.parse(text.replace(/^\uFEFF/u, ''), errors, { allowTrailingComma: true })
  if (errors.length || !settings || typeof settings !== 'object') throw new Error('Windows Terminal settings.json 无法解析')
  return settings
}

function readProfile(settings, requested) {
  const list = Array.isArray(settings.profiles) ? settings.profiles : settings.profiles?.list
  const profile = selectProfile((list ?? []).filter(item => item && typeof item === 'object'), settings.defaultProfile, requested)
  return { settings, profile, defaults: settings.profiles?.defaults ?? {} }
}

function inMode(value, mode) {
  return typeof value === 'string' ? value : value?.[mode]
}

function profileAppearance({ settings, profile, defaults }, systemMode = 'dark') {
  const fontFamily = profile.font?.face ?? profile.fontFace ?? defaults.font?.face ?? defaults.fontFace ?? 'Cascadia Mono'
  const themeName = inMode(settings.theme, systemMode) ?? 'dark'
  const legacyTheme = { legacyLight: 'light', legacyDark: 'dark', legacySystem: 'system' }[themeName]
  const appTheme = settings.themes?.find(theme => theme.name === themeName)?.window?.applicationTheme ?? legacyTheme ?? themeName
  const mode = appTheme === 'light' || appTheme === 'dark' ? appTheme : systemMode
  // Windows Terminal 分别继承 light 和 dark，字符串会设置两个模式。
  const name = inMode(profile.colorScheme, mode) ?? inMode(defaults.colorScheme, mode) ?? 'Campbell'
  const palette = settings.schemes?.find(item => item.name === name) ?? builtInSchemes.find(item => item.name === name)
  if (!palette) throw new Error(`Windows Terminal 配色「${name}」不可用`)
  return {
    profile: profile.name ?? profile.guid,
    fontFamily,
    foreground: color(profile.foreground ?? defaults.foreground ?? palette.foreground, 'foreground'),
    background: color(profile.background ?? defaults.background ?? palette.background, 'background'),
    ansi: ansiKeys.map(key => color(palette[key], key)),
  }
}

/** 将指定或自动选中的 Windows Terminal profile 解析为 xterm 使用的颜色顺序。 */
export function parseWindowsTerminal(text, requested = '', systemMode = 'dark') {
  return profileAppearance(readProfile(parseSettings(text), requested), systemMode)
}

async function findSettings() {
  let localAppData = process.env.LOCALAPPDATA
  if (process.platform !== 'win32') {
    if (process.platform !== 'linux' || !/wsl|microsoft/iu.test(release())) return
    // systemd 服务的 PATH 常只有 Linux 目录，且不继承交互式 WSL 变量。
    const { stdout } = await run(join(windowsSystem, 'cmd.exe'), ['/d', '/u', '/c', 'set LOCALAPPDATA'], {
      cwd: '/mnt/c/Windows', timeout: 5000, windowsHide: true, encoding: 'utf16le',
    })
    const windowsPath = /^LOCALAPPDATA=([^\r\n]+)$/imu.exec(stdout)?.[1]
    if (!windowsPath) return
    localAppData = (await run('wslpath', ['-u', windowsPath], { timeout: 5000 })).stdout.trim()
  }
  if (!localAppData) return
  for (const location of settingsLocations) {
    const candidate = join(localAppData, ...location)
    if (await access(candidate).then(() => true, () => false)) return candidate
  }
}

async function windowsMode() {
  const reg = process.platform === 'win32' ? 'reg.exe' : join(windowsSystem, 'reg.exe')
  try {
    const { stdout } = await run(reg, ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize',
      '/v', 'AppsUseLightTheme'], { timeout: 3000, windowsHide: true })
    return /REG_DWORD\s+0x1\b/u.test(stdout) ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

/** 供宿主端多个终端共享一次配置读取。原始设置留在宿主，只将选定的外观发送到浏览器。 */
export function createWindowsTerminalSettingsReader() {
  let detected
  return async settingsPath => {
    const filename = settingsPath || (detected ??= await findSettings())
    if (!filename) throw new Error('未找到 Windows Terminal settings.json')
    const settings = parseSettings(await readFile(filename, 'utf8'))
    let mode
    return {
      settings,
      async appearance(profile) {
        const source = readProfile(settings, profile)
        const requiresSystemMode = [source.profile.colorScheme, source.defaults.colorScheme].some(scheme => scheme && typeof scheme === 'object')
        return profileAppearance(source, requiresSystemMode ? await (mode ??= windowsMode()) : undefined)
      },
    }
  }
}

/** 优先读取显式配置，自动模式缓存已发现的位置，文件替换后仍从该路径重读。 */
export function createWindowsTerminalReader() {
  const read = createWindowsTerminalSettingsReader()
  return async (settingsPath, profile) => (await read(settingsPath)).appearance(profile)
}
