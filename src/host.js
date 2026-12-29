import z from '@deepseek-ai/schemastery'
import { assertBundlePlatform } from '@deepseek-ai/dsh-app-boot'
import pkg from '../package.json' with { type: 'json' }
import { createWindowsTerminalReader } from './windows-terminal.js'
import { route } from './protocol.js'

// 作为组合包的一行时，DSH 只检查外层包。模块加载前拒绝不支持的 Host，避免挂载客户端。
assertBundlePlatform(pkg.dsh.bundle.platforms, process.platform)

export const inject = ['webServer']

export const Config = z.object({
  settingsPath: z.string().default('').description('Windows Terminal settings.json 的 WSL 路径，留空自动查找').volatile(),
  profile: z.string().default('').description('Windows Terminal profile 的名称或 GUID，留空自动选择').volatile(),
})

/** 只向已登录的 DSH 客户端发布外观数据，配置文件和位置留在宿主。 */
export function apply(ctx, config) {
  const read = createWindowsTerminalReader()
  let lastGood = null
  let lastWarning
  let pending
  const refresh = async () => {
    try {
      lastGood = await read(config.settingsPath.get(), config.profile.get())
      lastWarning = undefined
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (lastWarning !== message) ctx.logger.warn('Terminal Sync: %s', message)
      lastWarning = message
    }
    return lastGood
  }
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: route, auth: 'required',
    async resource() {
      pending ??= refresh().finally(() => { pending = undefined })
      return Response.json(await pending, { headers: { 'cache-control': 'no-store' } })
    },
  }), 'terminal-sync: profile route')
}
