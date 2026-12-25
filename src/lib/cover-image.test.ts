/** Cover image links (src/lib/cover-image.ts). Run: npm run test:unit */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractFileKeyFromUrl, isHttpsUrl } from './cover-image'

test('the file key is read from both upload addresses', () => {
  assert.equal(extractFileKeyFromUrl('https://utfs.io/f/abc123.png'), 'abc123.png')
  assert.equal(extractFileKeyFromUrl('https://x1y2z3.ufs.sh/f/AbC123def'), 'AbC123def')
  assert.equal(extractFileKeyFromUrl('https://X1Y2Z3.UFS.SH/f/AbC123def'), 'AbC123def')
  // A query or fragment points at the same file.
  assert.equal(extractFileKeyFromUrl('https://x1y2z3.ufs.sh/f/AbC123def?w=640#top'), 'AbC123def')
})

test('a link on any other host is not an uploaded file', () => {
  for (const url of [
    'https://example.com/f/abc123',
    'https://utfs.io.example.com/f/abc123',
    'https://example.com/utfs.io/f/abc123',
    'https://notutfs.io/f/abc123',
    'https://cdn.utfs.io/f/abc123',
    'https://ufs.sh/f/abc123',
    'https://notufs.sh/f/abc123',
    'https://x1y2z3.ufs.sh.example.com/f/abc123',
    'https://x1y2z3.ufs.sh@example.com/f/abc123',
    'https://placehold.co/600x400',
  ]) {
    assert.equal(extractFileKeyFromUrl(url), null, url)
  }
})

test('only an https link to exactly one file has a key', () => {
  for (const url of [
    'http://utfs.io/f/abc123',
    'https://utfs.io/f/',
    'https://utfs.io/f/abc123/extra',
    'https://utfs.io/a/f/abc123',
    'https://utfs.io/abc123',
    'https://utfs.io',
    'utfs.io/f/abc123',
    'not a link',
    '',
  ]) {
    assert.equal(extractFileKeyFromUrl(url), null, url)
  }
})

test('a cover link must be https', () => {
  assert.equal(isHttpsUrl('https://example.com/cover.png'), true)
  assert.equal(isHttpsUrl('HTTPS://example.com/cover.png'), true)
  for (const url of ['http://example.com/cover.png', 'javascript:alert(1)', 'data:image/png;base64,AA==', '//example.com/cover.png', 'example.com', '']) {
    assert.equal(isHttpsUrl(url), false, url)
  }
})
