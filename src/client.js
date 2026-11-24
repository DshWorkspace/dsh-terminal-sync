import { colorPattern, route, tokenPrefix } from './protocol.js'

export const inject = ['theme']
const source = 'dsh-terminal-sync'
const refreshMs = 3000

/** 校验宿主快照并生成 DSH 主题覆盖，供原生终端的颜色和字体计算读取。 */
export function terminalTokens(profile) {
  if (!profile || typeof profile.fontFamily !== 'string' || !profile.fontFamily.trim()
    || !Array.isArray(profile.ansi) || profile.ansi.length !== 16) return
  const colors = [profile.background, profile.foreground, ...profile.ansi]
  if (!colors.every(value => typeof value === 'string' && colorPattern.test(value))) return
  const family = profile.fontFamily.replace(/[\u0000-\u001f\u007f]/gu, '').replace(/[\\"]/gu, '\\$&')
  const values = [
    ['font', `"${family}"`], ['background', profile.background], ['foreground', profile.foreground],
    ...profile.ansi.map((value, index) => [`ansi-${index}`, value]),
  ]
  return Object.fromEntries(values.map(([name, value]) => [tokenPrefix + name, { light: value, dark: value }]))
}

/** 以同源认证请求定期读取快照，停用时撤回主题覆盖并停止刷新。 */
export function apply(ctx) {
  ctx.effect(() => {
    const controller = new AbortController()
    let snapshot
    let dispose
    let timer
    const refresh = async () => {
      try {
        const response = await fetch(route, { signal: controller.signal })
        if (!response.ok) return
        const profile = await response.json()
        const tokens = terminalTokens(profile)
        const next = JSON.stringify(tokens)
        if (controller.signal.aborted || next === snapshot) return
        if (tokens) dispose = ctx.theme.overrideTokens(source, tokens)
        else {
          dispose?.()
          dispose = undefined
        }
        snapshot = next
      } catch {
        // 连接暂断期间保留最近的有效外观，下一次刷新继续读取。
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, refreshMs)
      }
    }
    void refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
      dispose?.()
    }
  }, 'terminal-sync: appearance')
}
