import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stripFrontmatter } from '../src/tools/skills.js'

test('stripFrontmatter keeps a plain body and removes LF/CRLF frontmatter', () => {
  assert.equal(stripFrontmatter('Just the body'), 'Just the body')
  assert.equal(stripFrontmatter('---\nname: x\n---\nBody\n'), 'Body\n')
  assert.equal(stripFrontmatter('---\r\nname: x\r\n---\r\nBody\r\n'), 'Body\r\n')
  assert.equal(stripFrontmatter('--- not frontmatter\nBody'), '--- not frontmatter\nBody')
})
