import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installTerminalBody, terminalTokens } from '../src/client.js'

test('输出独立于 DSH 明暗模式的终端字体和全部颜色', () => {
  const ansi = Array.from({ length: 16 }, (_, index) => '#' + (0x102000 + index).toString(16))
  const tokens = terminalTokens({ fontFamily: 'DejaVu Sans Mono for Powerline', foreground: '#d3d7cf', background: '#353945', ansi })
  assert.deepEqual(tokens['--dsh-terminal-profile-font'], { light: '"DejaVu Sans Mono for Powerline"', dark: '"DejaVu Sans Mono for Powerline"' })
  assert.deepEqual(tokens['--dsh-terminal-profile-background'], { light: '#353945', dark: '#353945' })
  assert.deepEqual(ansi.map((_, index) => tokens[`--dsh-terminal-profile-ansi-${index}`].dark), ansi)
})

test('无完整调色板时不覆盖原生终端', () => {
  assert.equal(terminalTokens(null), undefined)
  assert.equal(terminalTokens({ fontFamily: 'Mono', foreground: '#ffffff', background: '#000000', ansi: ['red'] }), undefined)
})

test('仅覆盖原生终端正文，跟随原生插件重载与停用并恢复原生视图', () => {
  const name = 'sidebar.right.pane.tab'
  const key = '@deepseek-ai/dsh-client-ui-sidebar-terminal'
  const files = { options: { key: 'files' } }
  const entries = new Set([files])
  let changed
  const slots = {
    entries: slot => slot === name ? [...entries] : [],
    subscribe(slot, callback) {
      assert.equal(slot, name)
      changed = callback
      return () => { changed = undefined }
    },
    register({ name: slot, key, priority, locale, inject }, component) {
      assert.equal(slot, name)
      const entry = { options: { key, priority }, locale, inject, component }
      entries.add(entry)
      return () => entries.delete(entry)
    },
  }
  const terminal = () => slots.entries(name).filter(entry => entry.options.key === key)
    .sort((a, b) => (a.options.priority ?? 0) - (b.options.priority ?? 0))
  const body = () => {}
  const stop = installTerminalBody(slots, body)
  assert.deepEqual([...entries], [files])
  const native = { options: { key }, locale: 'sidebarTerminal', inject: () => 'first' }
  entries.add(native)
  changed()
  changed()
  assert.equal(terminal().length, 2)
  assert.equal(terminal()[0].component, body)
  assert.equal(terminal()[0].inject, native.inject)
  assert.equal(terminal()[0].locale, native.locale)
  entries.delete(native)
  changed()
  assert.deepEqual([...entries], [files])
  const reloaded = { ...native, inject: () => 'second' }
  entries.add(reloaded)
  changed()
  assert.equal(terminal()[0].inject, reloaded.inject)
  stop()
  assert.equal(changed, undefined)
  assert.deepEqual([...entries], [files, reloaded])
})
