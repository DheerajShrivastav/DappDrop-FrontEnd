<p align="center">
  <img src="src/app/opengraph-image.png" alt="DappDrop: Don’t promise rewards. Lock them in. Public beta on Sepolia testnet." width="100%" />
</p>

<h1 align="center">DappDrop</h1>

<p align="center">
  <strong>Web3 quest campaigns with rewards in on-chain escrow</strong>
</p>

<p align="center">
  <a href="https://dapp-drop.dheerajshrivastav.me">Website</a> •
  <a href="https://dapp-drop.dheerajshrivastav.me/how-it-works">How it works</a> •
  <a href="https://dapp-drop.dheerajshrivastav.me/security">Security</a> •
  <a href="https://dapp-drop.dheerajshrivastav.me/changelog">Changelog</a> •
  <a href="https://github.com/DheerajShrivastav/Dapp-Drop-Smart-Contract">Contracts</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16-black?logo=next.js" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/Network-Sepolia%20testnet-f2b45e" alt="Network: Sepolia testnet" />
  <img src="https://img.shields.io/badge/License-MIT-blue" alt="License: MIT" />
</p>

A host locks a reward in a smart contract and lists some tasks. People complete the tasks, and the ones who qualify claim tokens or NFTs from the contract.

This repository is the web app: the public site, the campaign pages, the API that checks tasks, and the index of the contract's events. The contracts have [their own repository](https://github.com/DheerajShrivastav/Dapp-Drop-Smart-Contract). DappDrop is in public beta on the Sepolia testnet.

- [How a campaign works](#how-a-campaign-works)
- [Tasks](#tasks)
- [How it's built](#how-its-built)
- [Run it locally](#run-it-locally)
- [Settings](#settings)
- [Deploy](#deploy)
- [Checks](#checks)
- [Find your way around](#find-your-way-around)

## How a campaign works

1. **Draft.** The host writes the campaign, adds tasks and locks the reward in the contract. A campaign can't open without one.
2. **Open.** People join with a wallet and complete tasks, and each completed task is recorded on-chain. Once anyone has joined, nobody can end the campaign early.
3. **Ended.** The host publishes the reward list. Anyone can check it for 24 hours, then claims open.
4. **Closed.** Once the host closes the campaign, people have 30 more days to claim. After that, the host can take back what's left.

If nobody has joined, the host can cancel and get the reward back.

| Reward | How it's shared |
| --- | --- |
| Tokens (ERC-20) | Split equally, by completion rank, or by points |
| NFTs (ERC-721 or ERC-1155) | One for each wallet on the list |

Rank and points rewards have no list: the contract works out each amount itself.

## Tasks

| Task | How it's checked |
| --- | --- |
| Join a Discord server | A bot looks for the participant's linked Discord account in the server |
| Join a Telegram group or channel | A bot looks for the participant's linked Telegram account |
| Write a post on X | The app reads the public post and checks its author, the host's text and the participant's code |
| Follow, like or repost on X | Self-reported: the participant confirms it, and the page says so |
| Verified human | An outside provider confirms that the participant is a real person |

A host can also limit rewards to verified humans, and can ask AI for a first draft of the campaign.

## How it's built

| Where | What it holds or does |
| --- | --- |
| Contracts | Campaigns, participants, completed tasks, locked rewards and claims |
| Next.js app | The pages, and an API that checks tasks and builds reward lists |
| PostgreSQL (Prisma) | Descriptions and cover images, task settings, linked accounts and the full reward lists |
| Subgraph (The Graph) | An index of the contract's events, for lists of campaigns and participants. Without it, the app reads the chain directly |

When a task check passes, the server signs the result and records it on-chain. The contract doesn't accept any of the tasks above without that signature.

The app is written in TypeScript with the Next.js App Router, Tailwind CSS and Radix UI. Wallets go through RainbowKit, wagmi and ethers. Images use UploadThing, and AI drafts use Google Gemini.

## Run it locally

You need Node.js 20.9 or newer, an empty PostgreSQL database, and a browser wallet with some Sepolia ETH.

```bash
git clone https://github.com/DheerajShrivastav/DappDrop-FrontEnd.git
cd DappDrop-FrontEnd
npm ci
cp .env.example .env    # then fill in the settings below
npx prisma db push      # creates the tables in your database
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The app uses the contracts in [`src/app/config.ts`](./src/app/config.ts), so you don't need to deploy your own.

## Settings

[`.env.example`](./.env.example) explains every setting. These are the ones the app needs:

| Setting | What it is |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `NEXTAUTH_URL` | The site's address, `http://localhost:3000` on your machine |
| `NEXTAUTH_SECRET` | A long random text that signs wallet sessions |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | A WalletConnect project ID, from [Reown](https://dashboard.reown.com) |

The rest are optional. Without one, its feature doesn't work, or the app uses the default named here:

| Setting | What it's for |
| --- | --- |
| `SIGNER_PRIVATE_KEY`, `SUBMITTER_PRIVATE_KEY` | Recording checked tasks on-chain. The contract must have given the signer's address its signer role |
| `NEXT_PUBLIC_RPC_URL` | Your own Sepolia RPC address. The default is a public one, which may be slow or limited |
| `NEXT_PUBLIC_GRAPH_API_URL` | Reading campaign lists from the subgraph. Without it, the app reads the chain |
| `GEMINI_API_KEY` | AI drafts, with a key from [Google AI Studio](https://aistudio.google.com/app/apikey) |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`, `NEXT_PUBLIC_DISCORD_BOT_INVITE_URL` | Discord tasks |
| `TELEGRAM_BOT_TOKEN`, `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` | Telegram tasks, with a bot from [@BotFather](https://t.me/BotFather) |
| `NEXT_PUBLIC_HUMANITY_CLIENT_ID`, `NEXT_PUBLIC_HUMANITY_REDIRECT_URI`, `NEXT_PUBLIC_HUMANITY_ENVIRONMENT` | The verified-human check ([setup](./docs/integrations/HUMANITY_PROTOCOL.md)) |
| `UPLOADTHING_TOKEN` | Cover image uploads |

Keep private keys out of anything that starts with `NEXT_PUBLIC_`: those values are sent to every visitor's browser.

## Deploy

1. Import the repository on [Vercel](https://vercel.com).
2. Add the settings under **Project Settings → Environment Variables**, with your own address in `NEXTAUTH_URL` and `NEXT_PUBLIC_HUMANITY_REDIRECT_URI`.
3. Deploy.

`NEXT_PUBLIC_` settings are built into the site, so deploy again after changing one.

Three optional workers run outside the site. Add `:dry-run` to see what one would do, or `:loop` to keep it running.

| Command | What it does |
| --- | --- |
| `npm run keeper` | Ends campaigns whose end time has passed. Anyone can also do this from the campaign page |
| `npm run relayer` | Pays the network fee for claims. Without it, people claim with their own wallet |
| `npm run webhooks` | Delivers webhook notifications |

## Checks

```bash
npm run typecheck
npm run test:unit
npm run build
npm run check:bundle    # what the public pages load
```

GitHub runs these on pull requests that change code, along with browser checks (`npm run test:gates`) and a Lighthouse speed check of the home page. To run those two yourself, use the settings and commands in [`landing.yml`](./.github/workflows/landing.yml).

## Find your way around

```text
src/app/(landing)/   Public pages: home, how it works, security, about, changelog
src/app/(app)/       Campaign list, campaign page, new campaign, dashboard
src/app/api/         Task checks, reward lists, linked accounts, uploads
src/components/      Shared parts: app/ for the app, landing/ for the public pages
src/lib/             Contract calls, task checks, reward lists, sign-in
src/config/          Site settings, and the facts the public pages may state
prisma/              Database tables
subgraph/            The index of the contract's events
worker/              The three workers
tests/landing/       Browser checks
docs/                Setup guides and design notes
```

[`docs/integrations/`](./docs/integrations/) covers each outside service. [`docs/architecture/`](./docs/architecture/) holds design notes from while the app was being built, so some describe older versions.

## Contributing

Issues and pull requests are welcome. Never post a seed phrase or a private key.

## License

[MIT](./LICENSE)
