# MineWeave · 拼好矿

**Buy a miner together. Own your share. Use its hashrate.**

A working mining-asset application for the TapeOut ecosystem on X Layer. MineWeave connects native FAB mining NFTs and Firsto supply to community group buys, on-chain fractional ownership, actual-reward accounting and a distinct **FAB-H** hashrate asset.

**[Live X Layer app](https://mineweave.store/xlayer/)** · **[Judge demo & video](https://bingfasamsung-boop.github.io/mineweave-tapeout-accelerate/)** · [中文项目说明](docs/PROJECT.zh-CN.md) · [Deployment evidence](docs/DEPLOYMENTS.md)

## Start here — three minutes

1. Open the live app on X Layer, choose **FAB miners** and visit **Group buys**.
2. Click **Start a group buy** to inspect actual Firsto asks and purchase costs. Wallet-free browsing is available; starting a purchase needs your wallet.
3. Explore **My miners → Hashrate management** and **Hashrate trading**. A new wallet may have zero holdings and an empty order book. We do not seed fake liquidity or fake user balances.

The video records the production interface and stops before any wallet signature. Reproducible local EVM tests below demonstrate the asset lifecycle with clearly identified test assets. Those tests are not funded mainnet transactions.

## Why MineWeave

A whole mining NFT can exceed the amount one community member wants to commit. A group can coordinate a purchase, receive independently held on-chain shares, and account for the miner's actual rewards. Owners can trade shares, consolidate ownership for redemption, or convert eligible backing into hashrate. Firsto supplies whole-miner asks; MineWeave supplies collective ownership and the post-purchase lifecycle.

## What was built for TapeOut Accelerate

The BSC product is the earlier foundation. The October–November 2026 work submitted here is the native X Layer FAB integration: FAB-specific admission/reward adapters, FAB/FMM quote-market support, Firsto-backed atomic group purchases, named FAB-H and X-BEM-H pools, related rights-lending interfaces, independent MineWeave hosting, mobile wallet-flow fixes and Chinese/English UI. See [event additions and evidence](docs/EVENT-WORK.md). Deployment records and reproducible tests are linked rather than presented as an external security audit.

## Business model and first users

Initial users are FAB/TapeOut mining communities and community group-buy organizers. Acquisition starts with existing miner holders, Firsto listing discovery, community demos and organizer partnerships. The implemented Firsto group-buy route charges a **1% success service fee** on the miner ask price; Firsto's own fees are shown separately. A failed group buy follows the contract's refund path. This is a revenue mechanism, **not a claim of earned revenue or user traction**. Trading/management gives successful co-owners a reason to return.

## Readiness — what is and is not demonstrated

| Area | Current evidence / boundary |
|---|---|
| FAB contracts and UI | Deployed on X Layer (chain 196); live address registry, bytecode/receipt evidence and isolated lifecycle tests |
| Firsto supply | Live ask discovery + signed-order checks; three venue types and refund/duplicate-purchase paths tested locally |
| FAB-H | Separate named on-chain token/pool; eligible whole miners and shares, trade, transfer, loan repayment and redemption tested in isolated EVM |
| Rewards | Actual received FAB is allocated; no fixed-return or daily-yield promise |
| FAB/FMM/X-BEM token collateral | **Not enabled for automatic production lending**; independent price/depth/exposure admission is pending |
| BSC-backed X-BEM vouchers | Per-asset admission and continuing proofs apply; source-chain delivery/reverse redemption require holder acceptance |
| End-to-end commercial acceptance | No claim that every path has had a funded customer mainnet acceptance test |
| Security | No completed independent third-party security audit claimed |

## Reproduce locally

Node 22 and Git are required. No private key, seed phrase, paid RPC or funded wallet is required for these commands.

```sh
npm ci --ignore-scripts
npm run build
npm test
npm run test:contracts
npm run test:firsto
npm run serve
```

Open `http://127.0.0.1:8080/xlayer/`. Public reads use the same chain/data endpoints as the live interface. The preview does not provide or fund a wallet. Contract tests run an isolated Hardhat chain with test fixtures and exit without public broadcasts.

To reconstruct the reviewed X Layer contracts, run `npm run compile:fab`, `npm run compile:rig`, then `npm run compile:named:fab` and `npm run compile:named:rig`. The build checks the pinned source/artifact relationships; `solc` is pinned to 0.8.26, optimizer 100 runs, viaIR, Paris EVM.

## Repository map

- `mineweave-site/`: independent frontend source, reviewed overlays, X Layer integration and protocol-specific sources.
- `tapeflow-site-source/dev/miner-coop/`: project-owned Solidity foundations and fixtures used by the X Layer build.
- `deployments/`: public addresses and asset metadata, with chain IDs and code hashes.
- `evidence/`: public receipt/read-only verification records; no signing material.
- `docs/`: judge guide, event additions, source map and boundaries.
- `demo/`: video player and project guide published through GitHub Pages.

The repository is curated from the production workspace. SSH credentials, signing keys, private operational logs, server configuration and unfinished administrative workbenches are excluded. Do not infer that a public address is audited from its inclusion here.

## License and attribution

Project Solidity files retain their original SPDX headers. OpenZeppelin Contracts is installed as the separately licensed MIT dependency; browser Ethers retains its vendor attribution. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). TapeOut, Firsto, FAB and IGNIX are external ecosystems; this submission does not claim their endorsement or ownership.
