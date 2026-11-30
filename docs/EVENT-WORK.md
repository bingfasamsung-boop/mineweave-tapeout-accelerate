# Event-period work and evidence

Snapshot: 2026-11-30, Taipei time. This document separates the earlier BSC application from the additions entered for TapeOut Accelerate. It does not claim an award, audit or independent verification by an organizer.

| Layer | Event-period addition | Reproduce / inspect |
|---|---|---|
| Native mining | FAB ERC-721, POD reward/admission adapter, actual FAB income accounting | `protocol/contracts/FabMiningSource.sol`, `hashrate/FabHashrate.sol` |
| Ownership | X Layer FAB whole-miner custody, fractional ledger, FAB/FMM/OKB quote handling | `fab-markets.patch`, `fmm-wallet-bids.patch`, base `fresh-v2/` sources |
| Acquisition | Firsto signed ask + both batch variants; collective purchase settles into shares | `protocol/firsto/`, `npm run test:firsto` |
| Hashrate | Separate deployed FAB-H and X-BEM-H contracts, share bridge, spot/loan bindings | `protocol/named-h/`, `npm run test:contracts`, receipt evidence |
| UX / delivery | Independent site, FAB default, infinite ask loading, wallet review repair, shared bilingual desktop/mobile UI | frontend `overrides/`, `xlayer/`, `npm test` |

The deployed named pools and Firsto activation were verified on November 24/29. Public registries were re-fetched and matched the local source on November 30. Exact hashes, chain IDs, addresses and transaction references are available under `deployments/` and `evidence/`.

Earlier foundation: BSC mining partnerships, shares, H and lending source. This prior work is not described as newly created during the event. The archived production frontend baseline is version 134 / source commit `d372a5bcec614d0183d0ca9956a30ccfbb85fe91`; current behavior is built by explicit overlays with source-hash checks.

Paths in the table are relative to `mineweave-site/xlayer/` unless prefixed with a root source folder. External protocols and npm dependencies retain their authorship. The official event rules, not this document, determine eligibility and judging: https://web3.okx.com/xlayer/build-x-series
