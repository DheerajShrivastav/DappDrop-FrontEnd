import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claims } from '@/config/claims'
import { AREAS, RELEASES } from './releases'

test('releases are real days, newest first, one entry per day', () => {
  const dates = RELEASES.map((r) => r.date)
  for (const d of dates) assert.equal(new Date(d).toISOString().slice(0, 10), d)
  assert.deepEqual(dates, [...new Set(dates)].sort().reverse())
})

test('the newest contracts entry is the version that’s deployed', () => {
  const release = RELEASES.find((r) => r.changes.some((c) => c.source))!
  const { source } = release.changes.find((c) => c.source)!
  assert.deepEqual(
    [release.date, source!.version, source!.tag],
    [claims.contractsDeployedOn, `v${claims.deployVersion}`, claims.deployedTag],
  )
})

test('every area in the filter has something to show', () => {
  const used = new Set(RELEASES.flatMap((r) => r.changes.map((c) => c.area)))
  assert.deepEqual(AREAS.filter((a) => !used.has(a)), [])
})
