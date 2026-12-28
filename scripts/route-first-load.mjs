#!/usr/bin/env node
/**
 * 08-site: first-load JS per route (gzipped), from the build manifests. Run after `next build`.
 *
 *   node scripts/route-first-load.mjs                     # print every page route
 *   node scripts/route-first-load.mjs --json out.json     # also write { route: bytes }
 *   node scripts/route-first-load.mjs --baseline b.json   # compare; exits 1 if an app route
 *                                                         # grows > 10 kB gz or a marketing
 *                                                         # route grows at all (> 0.1 kB slack
 *                                                         # for chunk-hash noise)
 *
 * A route's first load = the root main files + every layout on its path + the page entry,
 * deduplicated, each file gzipped (level 9). Same method for the baseline and the candidate, so
 * the deltas are exact even if the absolute numbers differ slightly from `next build`'s table.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import zlib from 'node:zlib'

const NEXT = path.join(process.argv.includes('--dir') ? process.argv[process.argv.indexOf('--dir') + 1] : process.cwd(), '.next')
if (!existsSync(path.join(NEXT, 'build-manifest.json'))) {
  console.error('No .next build found: run `npm run build` first.')
  process.exit(1)
}
const root = JSON.parse(readFileSync(path.join(NEXT, 'build-manifest.json'), 'utf8')).rootMainFiles ?? []

// Each entry (a layout or a page) has its own chunk, static/chunks/app/<entry>-<hash>.js. The
// page's client reference manifest names the shared chunks that load together with it.
const filesUnder = (dir) => readdirSync(path.join(NEXT, dir), { recursive: true }).map((f) => `${dir}/${f}`)
const chunkFiles = filesUnder('static/chunks/app').filter((f) => f.endsWith('.js'))
const isChunkOf = (entry) => (f) => decodeURIComponent(f).replace(/-[^-/]+\.js$/, '') === `static/chunks/app${decodeURIComponent(entry)}`
const readManifest = (file) => {
  const context = {}
  context.globalThis = context
  vm.runInNewContext(readFileSync(path.join(NEXT, file), 'utf8'), context)
  return Object.entries(context.__RSC_MANIFEST)[0]
}

const gzCache = new Map()
const gz = (f) => {
  if (!gzCache.has(f)) gzCache.set(f, zlib.gzipSync(readFileSync(path.join(NEXT, f)), { level: 9 }).length)
  return gzCache.get(f)
}

const MARKETING = new Set(['/', '/about', '/changelog', '/how-it-works', '/security'])
const out = {}
for (const file of filesUnder('server/app').filter((f) => f.endsWith('/page_client-reference-manifest.js'))) {
  const [key, manifest] = readManifest(file)
  const loadedTogether = Object.values(manifest.clientModules).map((m) => m.chunks.filter((c) => c.endsWith('.js')).map(decodeURIComponent))
  const segs = key.split('/').slice(1, -1) // e.g. ['(app)', 'campaign', '[id]']
  const files = new Set(root)
  const layouts = ['/layout']
  for (let i = 1; i <= segs.length; i++) layouts.push('/' + segs.slice(0, i).join('/') + '/layout')
  for (const entry of [...layouts, key]) {
    const isOwn = isChunkOf(entry)
    for (const f of [...chunkFiles.filter(isOwn), ...loadedTogether.filter((l) => l.some(isOwn)).flat()]) files.add(f)
  }
  const route = '/' + segs.filter((s) => !/^\(.*\)$/.test(s)).join('/').replace(/%5F/g, '_')
  out[route === '/' ? '/' : route.replace(/\/$/, '')] = [...files].reduce((n, f) => n + gz(f), 0)
}

const argv = process.argv
const jsonAt = argv.indexOf('--json')
if (jsonAt > -1) writeFileSync(argv[jsonAt + 1], JSON.stringify(out, null, 2) + '\n')

const baseAt = argv.indexOf('--baseline')
const base = baseAt > -1 ? JSON.parse(readFileSync(argv[baseAt + 1], 'utf8')) : null
let failed = 0
const rows = Object.entries(out)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([route, bytes]) => {
    const row = { route, kB: +(bytes / 1024).toFixed(2) }
    if (base && base[route] !== undefined) {
      const d = (bytes - base[route]) / 1024
      const limit = MARKETING.has(route) ? 0.1 : 10
      row.baseKB = +(base[route] / 1024).toFixed(2)
      row.deltaKB = +d.toFixed(2)
      row.ok = d <= limit
      if (!row.ok) failed++
    }
    return row
  })
console.table(rows)
if (failed) {
  console.error(`route-first-load: ${failed} route(s) over budget`)
  process.exit(1)
}
