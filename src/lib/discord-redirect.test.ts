import assert from 'node:assert/strict'
import { test } from 'node:test'
import { discordRedirectUri } from './discord-redirect'

const PATH = '/api/auth/discord/callback'
const live = {
  NODE_ENV: 'production',
  NEXTAUTH_URL: 'https://app.example.com',
  SIWE_ALLOWED_DOMAINS: 'www.example.org, staging.example.org:8443',
}

test('people return to the address they started from, when it is one of ours', () => {
  assert.equal(discordRedirectUri('app.example.com', live), `https://app.example.com${PATH}`)
  assert.equal(discordRedirectUri('www.example.org', live), `https://www.example.org${PATH}`)
  assert.equal(discordRedirectUri('staging.example.org:8443', live), `https://staging.example.org:8443${PATH}`)
  assert.equal(discordRedirectUri('WWW.Example.org', live), `https://www.example.org${PATH}`)
})

test('any other host, or none, gets NEXTAUTH_URL', () => {
  const own = `https://app.example.com${PATH}`
  const others = [null, '', 'example.org', 'www.example.org.other.net', 'www.example.org:8443', 'www.example.org/x', 'user@www.example.org', 'localhost:3000']
  for (const host of others) assert.equal(discordRedirectUri(host, live), own, String(host))
})

test('the callback works out the same address as the start', () => {
  for (const host of ['app.example.com', 'www.example.org', 'unknown.example.net', null]) {
    const sent = discordRedirectUri(host, live)
    assert.equal(discordRedirectUri(new URL(sent).host, live), sent, String(host))
  }
})

test('NEXTAUTH_URL keeps its own scheme, and a trailing slash or path is dropped', () => {
  const lan = { NODE_ENV: 'development', NEXTAUTH_URL: 'http://192.168.1.5:3000/' }
  assert.equal(discordRedirectUri('192.168.1.5:3000', lan), `http://192.168.1.5:3000${PATH}`)
  assert.equal(discordRedirectUri(null, { NEXTAUTH_URL: 'https://app.example.com/home' }), `https://app.example.com${PATH}`)
})

test('local development uses http, also when NEXTAUTH_URL is missing or malformed', () => {
  const local = `http://localhost:3000${PATH}`
  assert.equal(discordRedirectUri('localhost:3000', { NODE_ENV: 'development', NEXTAUTH_URL: 'https://app.example.com' }), local)
  assert.equal(discordRedirectUri('localhost:3000', {}), local)
  assert.equal(discordRedirectUri(null, { NEXTAUTH_URL: 'not a url' }), local)
})

test('a Vercel deployment’s own address counts as ours', () => {
  const preview = { ...live, VERCEL_URL: 'app-abc123.vercel.app', VERCEL_BRANCH_URL: 'app-git-x.vercel.app' }
  assert.equal(discordRedirectUri('app-git-x.vercel.app', preview), `https://app-git-x.vercel.app${PATH}`)
  assert.equal(discordRedirectUri('other-git-x.vercel.app', preview), `https://app.example.com${PATH}`)
})
