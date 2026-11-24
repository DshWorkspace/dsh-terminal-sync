import assert from 'node:assert/strict'
import { test } from 'node:test'
import { terminalTokens } from '../src/client.js'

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
