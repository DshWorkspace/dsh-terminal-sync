import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { chromium } from 'playwright-core'

/** 在隔离配置目录启动 Windows Edge，以 Windows 已安装字体验收 Powerline 字形。 */
export async function startWindowsEdge(executable, directory) {
  await mkdir(directory)
  const userData = execFileSync('wslpath', ['-w', directory], { encoding: 'utf8' }).trim()
  const process = spawn(executable, ['--headless=new', '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--remote-debugging-port=0', '--user-data-dir=' + userData, 'about:blank'],
  { cwd: '/mnt/c/Windows', stdio: 'ignore' })
  const close = async () => {
    if (process.exitCode === null && process.signalCode === null) {
      process.kill()
      await once(process, 'exit')
    }
  }
  try {
    for (let attempt = 0; attempt < 40 && process.exitCode === null; attempt++) {
      const port = await readFile(join(directory, 'DevToolsActivePort'), 'utf8').catch(() => '')
      if (port) return { browser: await chromium.connectOverCDP('http://127.0.0.1:' + port.split('\n')[0]), close }
      await setTimeout(250)
    }
    throw new Error('Windows Edge 未启动调试端口')
  } catch (error) {
    await close()
    throw error
  }
}
