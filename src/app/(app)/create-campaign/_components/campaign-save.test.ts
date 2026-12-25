/** The wizard's last step (campaign-save.ts): what is sent, and what the host is told. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { campaignSaves, sendSaves, type CampaignSave } from './campaign-save'
import { PLACEHOLDER_IMAGE_URL, type CampaignFormValues } from './campaign-form'

const erc20 = (settlementMode = 'MERKLE') =>
  ({ type: 'ERC20', tokenAddress: '0x51e2c0f3a4b5c6d7e8f9a0b1c2d3e4f5b8a907bd', amount: '2500', settlementMode }) as CampaignFormValues['reward']

const form = (values: Partial<CampaignFormValues> = {}): CampaignFormValues => ({
  title: 'Example: Testnet launch quest',
  shortDescription: 'Try the Example protocol.',
  description: 'Example is a lending protocol on Sepolia. Take a test loan and join our Discord.',
  dates: { from: new Date(0), to: new Date(1) },
  imageUrl: PLACEHOLDER_IMAGE_URL,
  humanityGated: false,
  tasks: [{ type: 'SOCIAL_FOLLOW', description: 'Follow @example on X', xHandle: '@example' }],
  reward: erc20(),
  ...values,
})
const saves = (data: CampaignFormValues, extra: Partial<Parameters<typeof campaignSaves>[0]> = {}) =>
  campaignSaves({ campaignId: '12', data, cover: null, autoHumanityTask: false, ...extra })

test('the details go out in one request, with the upload token only for an uploaded cover', () => {
  const [plain] = saves(form())
  assert.equal(plain.url, '/api/campaigns/12/image')
  assert.deepEqual(plain.parts, ['Descriptions'])
  assert.deepEqual(plain.body, {
    imageUrl: PLACEHOLDER_IMAGE_URL,
    uploadToken: undefined,
    shortDescription: 'Try the Example protocol.',
    longDescription: 'Example is a lending protocol on Sepolia. Take a test loan and join our Discord.',
    rewardType: 'ERC20',
    rewardName: '2500 token pool',
    humanityGated: false,
    allocationPolicy: 'EQUAL_SPLIT',
  })

  const [pasted] = saves(form({ imageUrl: 'https://example.com/cover.png' }))
  assert.equal(pasted.body.imageUrl, 'https://example.com/cover.png')
  assert.deepEqual(pasted.parts, ['Cover image and descriptions'])

  const [uploaded] = saves(form(), { cover: { url: 'https://x1.ufs.sh/f/Key1', token: 'token-1' } })
  assert.equal(uploaded.body.imageUrl, 'https://x1.ufs.sh/f/Key1')
  assert.equal(uploaded.body.uploadToken, 'token-1')
  assert.deepEqual(uploaded.parts, ['Cover image and descriptions'])
})

test('“Verified humans only” is named as its own part', () => {
  const [details] = saves(form({ humanityGated: true, reward: erc20('RANK_TIERED') }))
  assert.equal(details.body.humanityGated, true)
  assert.equal(details.body.allocationPolicy, 'ON_CHAIN_RANK_TIERED')
  assert.deepEqual(details.parts, ['Descriptions', '“Verified humans only”'])
})

test('each task with settings gets its own request, under its on-chain index', () => {
  const data = form({
    tasks: [
      { type: 'JOIN_DISCORD', description: 'Join the server', verificationData: '1024', discordInviteLink: 'https://discord.com/invite/example' },
      { type: 'ONCHAIN_TX', description: 'Use the app' }, // nothing to save
      { type: 'JOIN_TELEGRAM', description: 'Join the group', verificationData: '@example', telegramInviteLink: 'https://t.me/example_group' },
      { type: 'ONCHAIN_TX', description: 'Send 0.001 ETH', paymentRequired: true, paymentRecipient: '0x51e2c0f3a4b5c6d7e8f9a0b1c2d3e4f5b8a907bd', tokenSymbol: 'ETH', amount: '0.001', amountDisplay: '0.001 ETH' },
      { type: 'HUMANITY_VERIFICATION', description: 'Verify', humanityPreset: ['is_human', 'is_21_plus'] },
      { type: 'SOCIAL_FOLLOW', description: 'Follow', xHandle: '@example' },
      { type: 'RETWEET', description: 'Repost', xPostUrl: 'https://x.com/example/status/123' },
      { type: 'SOCIAL_POST', description: 'Post', xRequiredText: '#example' },
    ],
  })
  const tasks = saves(data).slice(1)
  assert.ok(tasks.every((s) => s.url === '/api/campaign-task-metadata' && s.body.campaignId === 12))
  assert.deepEqual(tasks.map((s) => s.body.taskIndex), [0, 2, 3, 4, 5, 6, 7])
  assert.deepEqual(tasks[0].parts, ['Task 1: Join the server'])
  assert.deepEqual(tasks[0].body, {
    campaignId: 12,
    taskIndex: 0,
    taskType: 'JOIN_DISCORD',
    discordInviteLink: 'https://discord.gg/example',
    discordServerId: '1024',
  })
  assert.equal(tasks[1].body.telegramChatId, '@example')
  assert.equal((tasks[2].body.metadata as Record<string, unknown>).chainId, 11155111)
  assert.equal((tasks[2].body.metadata as Record<string, unknown>).tokenAddress, null)
  assert.deepEqual(tasks[3].body.metadata, { humanityPreset: ['is_human', 'is_21_plus'] })
  assert.deepEqual(tasks[4].body.metadata, { xHandle: 'example' })
  assert.equal((tasks[5].body.metadata as Record<string, unknown>).xPostId, '123')
  assert.deepEqual(tasks[6].body.metadata, { xRequiredText: '#example' })
})

test('the added verified-human task is saved after the host’s own tasks', () => {
  const all = saves(form({ humanityGated: true, reward: erc20('SCORE_TIERED') }), { autoHumanityTask: true })
  assert.deepEqual(all[all.length - 1], {
    parts: ['The required verified-human task'],
    url: '/api/campaign-task-metadata',
    body: { campaignId: 12, taskIndex: 1, taskType: 'HUMANITY_VERIFICATION', metadata: { humanityPreset: ['is_human'] } },
  })
})

// --- sending ------------------------------------------------------------------------------------

const three: CampaignSave[] = ['a', 'b', 'c'].map((n) => ({ parts: [n], url: `/${n}`, body: { n } }))
/** A fetch that answers per URL and records what was sent. */
function server(answers: Record<string, () => Response>) {
  const sent: string[] = []
  const fetchImpl = (async (url: string) => {
    sent.push(url)
    return (answers[url] ?? (() => Response.json({ success: true })))()
  }) as unknown as typeof fetch
  return { sent, fetchImpl }
}

test('nothing is left over when every request is accepted', async () => {
  const { sent, fetchImpl } = server({})
  assert.deepEqual(await sendSaves(three, fetchImpl), [])
  assert.deepEqual(sent, ['/a', '/b', '/c'])
})

test('a refused request is reported with the server’s reason, and the others are still sent', async () => {
  const { sent, fetchImpl } = server({ '/a': () => Response.json({ error: 'Only this campaign’s host can change its details.' }, { status: 403 }) })
  const unsaved = await sendSaves(three, fetchImpl)
  assert.deepEqual(sent, ['/a', '/b', '/c'])
  assert.deepEqual(unsaved, [{ ...three[0], reason: 'Only this campaign’s host can change its details.' }])

  // Trying again sends only that one.
  const again = server({})
  assert.deepEqual(await sendSaves(unsaved, again.fetchImpl), [])
  assert.deepEqual(again.sent, ['/a'])
})

test('a reason is always plain words', async () => {
  const cases: Array<[() => Response, RegExp]> = [
    [() => { throw new TypeError('Failed to fetch') }, /^We couldn’t reach DappDrop\./],
    [() => Response.json({ error: 'Not authenticated' }, { status: 401 }), /^Your sign-in has expired\./],
    [() => Response.json({ error: 'Internal server error' }, { status: 500 }), /^Something went wrong on our side\./],
    [() => new Response('<html>Gateway timeout</html>', { status: 504 }), /^Something went wrong on our side\./],
    [() => new Response('nope', { status: 400 }), /^Something went wrong on our side\./],
    [() => Response.json({ error: 'Could not read the campaign from the network. Please try again.' }, { status: 503 }), /^Could not read the campaign/],
  ]
  for (const [answer, expected] of cases) {
    const [first] = await sendSaves(three.slice(0, 1), server({ '/a': answer }).fetchImpl)
    assert.match(first.reason, expected)
  }
})
