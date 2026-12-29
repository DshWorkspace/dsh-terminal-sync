import { colorPattern, route, tokenPrefix } from './protocol.js'

export const inject = ['theme', 'slots']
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

/** 用 keyed slot 的优先级覆盖原生正文，沿用原插件的终端视图和翻译。
 * 原生插件可独立重载，替换条目也要跟着释放，不能持有旧控制器。 */
export function installTerminalBody(slots, component) {
  const name = 'sidebar.right.pane.tab'
  const key = '@deepseek-ai/dsh-client-ui-sidebar-terminal'
  let current, remove
  function sync() {
    const native = slots.entries(name).find(entry => entry.options.key === key && (entry.options.priority ?? 0) === 0)
    if (current === native) return
    current = native
    remove?.()
    remove = native && slots.register({ name, key, priority: -1, locale: native.locale, inject: native.inject }, component)
  }
  const unsubscribe = slots.subscribe(name, sync)
  sync()
  return () => { unsubscribe(); remove?.() }
}

/** 以同源认证请求定期读取快照，停用时撤回主题覆盖并停止刷新。 */
export function apply(ctx) {
  ctx.effect(() => {
    const controller = new AbortController()
    let snapshot
    let dispose
    let restore
    let timer
    const refresh = async () => {
      try {
        const response = await fetch(route, { signal: controller.signal })
        if (!response.ok) return
        const profile = await response.json()
        const tokens = terminalTokens(profile)
        const next = JSON.stringify(tokens)
        if (controller.signal.aborted || next === snapshot) return
        if (tokens) {
          // 只有可用的外观才需要加载 xterm 正文；配色变化无需重挂视图。
          if (!restore) {
            const { TerminalBody } = await import('terminal-body')
            if (controller.signal.aborted) return
            restore = installTerminalBody(ctx.slots, TerminalBody)
          }
          dispose = ctx.theme.overrideTokens(source, tokens)
        } else {
          restore?.()
          restore = undefined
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
      restore?.()
      dispose?.()
    }
  }, 'terminal-sync: appearance')
}
