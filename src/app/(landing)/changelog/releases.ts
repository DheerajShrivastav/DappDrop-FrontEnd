import { claims } from '@/config/claims'

/**
 * What /changelog lists, newest first: what a visitor can now do or rely on, in plain words. Each day
 * is the one it went live, in UTC. Smaller fixes stay out; the page links to every commit.
 *
 * Every line is a fact about what shipped: no hype, and no outcome we can't show (08-site handoff).
 * The verified-human provider is named only with `humanityNaming`, and payment tasks show only with
 * `paymentTaskChainLocked`. releases.test.ts fails until the deployed contracts
 * (src/config/claims.ts) have their entry.
 */
export const AREAS = ['App', 'Contracts', 'Rewards', 'Tasks', 'AI'] as const
export type Area = (typeof AREAS)[number]

export type Change = {
  area: Area
  title: string
  items: string[]
  /** A contracts version, and its tag in the contracts repo. */
  source?: { version: string; tag: string }
}
export type Release = { date: string; changes: Change[] }

const human = claims.humanityNaming ? 'Humanity Protocol' : 'our verified-human provider'
const humanSdk = claims.humanityNaming ? 'Humanity Protocol’s v2 OAuth SDK' : 'the provider’s v2 OAuth SDK'

export const RELEASES: Release[] = [
  {
    date: '2026-12-29',
    changes: [
      {
        area: 'Rewards',
        title: 'Campaign pages show the locked amount',
        items: [
          'Cards and campaign pages show how many tokens the host locked in the contract, and the campaign page links to the token.',
          'For NFTs, the campaign page shows how many are locked until the reward list is out.',
        ],
      },
    ],
  },
  {
    date: '2026-12-27',
    changes: [
      {
        area: 'App',
        title: 'The campaign form saves itself',
        items: [
          'What a host fills in, an AI draft included, is saved in their browser as they type. A refresh or a closed tab doesn’t lose it.',
          'If creating a campaign is interrupted, “Finish setup” carries on from there. It reads the contract first, so a step that’s done isn’t sent again.',
          'A host can cancel a draft from its campaign page. Locked tokens come back at once; NFTs take one more step.',
        ],
      },
      {
        area: 'Tasks',
        title: 'Task rules people can see up front',
        items: [
          'Turning on “Verified humans only” adds a required verified-human task, so participants see it before they join.',
          'What a task is checked against, like the Discord server, can’t be changed once the campaign is open.',
        ],
      },
      {
        area: 'Rewards',
        title: 'Each copy of an NFT is one prize',
        items: ['An NFT with 10 copies (ERC-1155) goes to up to 10 winners, one copy each.'],
      },
    ],
  },
  {
    date: '2026-12-26',
    changes: [
      {
        area: 'AI',
        title: 'AI drafts use your wallet sign-in',
        items: ['Each wallet can make up to 20 AI drafts a day.'],
      },
    ],
  },
  {
    date: '2026-12-25',
    changes: [
      {
        area: 'Contracts',
        title: 'Contracts v0.7.1: no opening without a reward',
        items: ['A campaign opens only when the contract holds its tokens or NFTs, or the host’s written promise of an off-chain prize.'],
        source: { version: 'v0.7.1', tag: 'v0.7.1-sepolia' },
      },
      {
        area: 'Rewards',
        title: 'Complete reward lists, and a way to take back the rest',
        items: [
          'A reward list is made only after every participant the contract counted has been checked.',
          'A campaign page says so when no reward is locked in the contract.',
          'Hosts can take back unclaimed tokens and NFTs from the campaign page, 30 days after closing.',
        ],
      },
      {
        area: 'Tasks',
        title: 'One person, one wallet',
        items: [
          'The verified-human check ties each person to one wallet. We store a hash of the provider’s ID for them, never the ID itself.',
          'DappDrop records checked tasks on the contract and pays the gas, within daily limits. When we can’t, the page asks before it opens your wallet.',
        ],
      },
      {
        area: 'App',
        title: 'One wallet sign-in, and a light theme that stays',
        items: [
          'One sign-in covers saving a campaign, its cover image and its task settings.',
          'If part of a new campaign isn’t saved, the last step says what and why, and offers “Try again”.',
          'Choose the light theme, and it now stays on across the app.',
        ],
      },
    ],
  },
  {
    date: '2026-11-11',
    changes: [
      {
        area: 'Tasks',
        title: 'Join links on Discord and Telegram tasks',
        items: ['Each task links straight to the server or group. Only Discord and Telegram’s own invite links are accepted.'],
      },
    ],
  },
  {
    date: '2026-10-27',
    changes: [
      {
        area: 'App',
        title: 'A new DappDrop',
        items: [
          'A new home page built around the escrow vault in 3D, and new pages for How it works and Security, in a dark and a light theme.',
          'The app has the same design and fits phones.',
          'Labels like Open and Ended follow the contract and the clock, and contract errors are explained in plain words.',
        ],
      },
      {
        area: 'Contracts',
        title: 'Contracts v0.7.0: stricter task and reward rules',
        items: [
          'Only our verifier or the contract itself can mark a task complete.',
          'By-points rewards pay only wallets that finished every required task.',
          'Ranked and by-points campaigns that nobody joined can be cancelled for an immediate refund.',
          'A host can’t close a campaign that pays from a reward list before that list is published.',
          'An NFT held for one campaign can only leave through that campaign.',
          'The contract caps any platform fee at 10% of a host’s deposit.',
        ],
        source: { version: 'v0.7.0', tag: 'v0.7.0-sepolia' },
      },
      {
        area: 'Tasks',
        title: 'Linked accounts and checked posts on X',
        items: [
          'Participants connect Discord through its own sign-in and Telegram through its login widget. Membership is checked for the linked account only, and an account links to one wallet at a time.',
          'A new task, “Write a post on X”: the participant posts a personal code with the host’s text, and our app reads the public post to check both.',
          'Following, liking and reposting on X are still self-reported, and labelled that way.',
        ],
      },
    ],
  },
  {
    date: '2026-10-01',
    changes: [
      {
        area: 'App',
        title: 'A campaign form that checks first',
        items: [
          'Hosts pick a start and a duration, checked against the contract’s limits: 1 hour to 365 days.',
          'The reward token and the host’s balance are checked before the first transaction.',
          'Covers upload by drag and drop, with a preview.',
        ],
      },
      {
        area: 'AI',
        title: 'AI drafts you can stop',
        items: ['Drafting has a time limit, and a host can cancel it or skip to the form.'],
      },
    ],
  },
  {
    date: '2026-09-13',
    changes: [
      {
        area: 'App',
        title: 'The app moves to escrow',
        items: [
          'Hosts lock the reward in the contract before a campaign opens, and winners claim it from there.',
          'Reward lists are public during the 24-hour review, with a CSV download and a way to report a concern.',
          'Sign in with your wallet: a free signature, not a transaction.',
        ],
      },
    ],
  },
  {
    date: '2026-07-20',
    changes: [
      {
        area: 'Contracts',
        title: 'Contracts v0.6.0: rewards in escrow',
        items: [
          'The contract holds a campaign’s tokens or NFTs, not the host.',
          'Three ways to pay: from a published list, by rank, or by points.',
          'Claims open 24 hours after a reward list is published.',
          'Once its end time has passed, anyone can end a campaign. It doesn’t have to be the host.',
        ],
        source: { version: 'v0.6.0', tag: 'v0.6.0' },
      },
    ],
  },
  {
    date: '2026-05-05',
    changes: [
      {
        area: 'Tasks',
        title: 'The verified-human check moves to OAuth',
        items: [`Sign-in for the check now uses ${humanSdk}, replacing the v1 API.`],
      },
    ],
  },
  {
    date: '2026-04-22',
    changes: [
      {
        area: 'AI',
        title: 'AI campaign drafting, rebuilt',
        items: [
          'Drafts come from a planner, generator and validator pipeline on Google Gemini, replacing Genkit.',
          'Each draft is checked against the campaign schema and retried with feedback when it fails.',
        ],
      },
    ],
  },
  {
    date: '2025-12-01',
    changes: [
      {
        area: 'App',
        title: 'A redesigned app',
        items: ['New layouts for the dashboard, campaign cards and the campaign page.', 'Responsive layouts across the app.'],
      },
    ],
  },
  ...(claims.paymentTaskChainLocked
    ? [
        {
          date: '2025-11-29',
          changes: [
            {
              area: 'Tasks' as const,
              title: 'Payment tasks',
              items: ['A task that asks for an on-chain payment, checked by transaction hash, amount and recipient.'],
            },
          ],
        },
      ]
    : []),
  {
    date: '2025-11-20',
    changes: [
      {
        area: 'Tasks',
        title: 'A verified-human task',
        items: [`A task type that checks a wallet with ${human}.`, 'It fails closed: a task with missing verification settings doesn’t pass.'],
      },
    ],
  },
  {
    date: '2025-11-07',
    changes: [
      {
        area: 'Tasks',
        title: 'Telegram membership checks',
        items: ['Our bot checks that a participant has joined a Telegram channel or group.', 'Invite links on Telegram tasks are validated.'],
      },
    ],
  },
  {
    date: '2025-09-20',
    changes: [
      { area: 'Tasks', title: 'Discord membership checks', items: ['Our bot checks that a participant has joined a Discord server.'] },
    ],
  },
  {
    date: '2025-08-31',
    changes: [
      {
        area: 'Contracts',
        title: 'Contract update, phase 1',
        items: [
          'OpenZeppelin ReentrancyGuard and Pausable.',
          'Separate host and admin roles.',
          'Campaign time windows enforced by the contract.',
          'Rate limits against spam.',
        ],
      },
    ],
  },
  {
    date: '2025-08-13',
    changes: [
      {
        area: 'AI',
        title: 'Draft a campaign with AI',
        items: ['Generate a title, description and tasks from a short project description, then edit them before you publish.'],
      },
    ],
  },
  {
    date: '2025-08-05',
    changes: [
      {
        area: 'Contracts',
        title: 'Anyone can become a host',
        items: ['One transaction on the Create Campaign page registers your wallet as a host. No admin approval.'],
      },
    ],
  },
  {
    date: '2025-08-02',
    changes: [
      {
        area: 'App',
        title: 'DappDrop v1.0',
        items: ['Hosts create campaigns and add tasks.', 'Participants join, complete tasks and track their progress.', 'A host dashboard with analytics.'],
      },
    ],
  },
]
