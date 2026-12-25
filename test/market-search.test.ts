/**
 * `/marketplace search` row rendering.
 * @module dsh-pi/test/market-search
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { marketSearchRows } from '../src/terminal/chat/marketplace/market-search.ts'

test('marketSearchRows renders one header per index and one row per entry', () => {
  const rows = marketSearchRows([
    {
      url: 'https://market.example/index.json',
      title: 'Acme Market',
      entries: [
        { name: '@acme/tools', defaultVersion: '1.2.3', installation: { status: 'installed' } },
        { name: '@acme/lint', installation: { status: 'not-installed' } },
      ],
    },
    { url: 'https://empty.example/index.json', entries: [] },
  ])
  const text = rows.map(row => row.text).join('\n')
  assert.match(text, /Acme Market · https:\/\/market\.example\/index\.json/u)
  assert.match(text, /@acme\/tools 1\.2\.3 · installed/u)
  assert.match(text, /@acme\/lint$/mu)
  assert.match(text, /https:\/\/empty\.example\/index\.json/u)
  assert.match(text, /no matches/u)
})
