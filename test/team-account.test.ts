/**
 * `/team` and `/balance` panel rows.
 * @module dsh-pi/test/team-account
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { balanceRows, teamRows } from '../src/terminal/chat/host/team-account.ts'

test('teamRows shows mode, counts and each task', () => {
  const rows = teamRows(true, [
    { id: 't1', subject: 'Audit deps', status: 'in_progress', ownerName: 'scout' },
    { id: 't2', subject: 'Write report', status: 'completed' },
  ])
  const text = rows.map(row => row.text).join('\n')
  assert.match(text, /mode {6}on/u)
  assert.match(text, /tasks {5}2 · pending 0 · in progress 1 · completed 1/u)
  assert.match(text, /t1 {2}in_progress {2}Audit deps · scout/u)
  assert.match(text, /t2 {2}completed {2}Write report/u)
})

test('teamRows says so when the board is empty', () => {
  const rows = teamRows(false, [])
  assert.match(rows.map(row => row.text).join('\n'), /mode {6}off/u)
  assert.match(rows.map(row => row.text).join('\n'), /No team tasks yet\./u)
})

test('balanceRows renders state, wallets, bonus and notes', () => {
  const rows = balanceRows(
    { status: 'credential-stored' },
    [{ currency: 'CNY', amount: '12.50' }],
    [{ currency: 'CNY', amount: '1.00' }],
  )
  const text = rows.map(row => row.text).join('\n')
  assert.match(text, /account {3}signed in/u)
  assert.match(text, /CNY {6}12\.50/u)
  assert.match(text, /CNY {6}1\.00 \(bonus\)/u)

  const signedOut = balanceRows({ status: 'signed-out' }, undefined, [], 'query timed out')
  const out = signedOut.map(row => row.text).join('\n')
  assert.match(out, /account {3}signed out/u)
  assert.match(out, /balance {3}query timed out/u)
})
