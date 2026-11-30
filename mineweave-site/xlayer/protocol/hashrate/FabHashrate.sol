// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {FabMiningSource, IFabMining} from "FabMiningSource.sol";
import {HashratePool} from "hashpool/HashratePool.sol";
import {LegacyShareBridge} from "hashpool/LegacyShareBridge.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";

interface IFabProcessor {
    function processorMultiplier(address collection) external view returns (uint256);
}

interface IFabHShareLedger {
    function bem() external view returns (address);
    function mining() external view returns (address);
}

/// Ordinary verified FAB circuits only. Personal OKB/BEM boosts and the rotating
/// best-design slot cannot increase H issuance. FAB rewards are credited by cash received.
contract FabHashrateSource is FabMiningSource {
    function inspect(address collection, uint256 id) external view returns (uint256 power, bool ok, bool revoked) {
        bytes32 key = minerKey(collection, id);
        if (MINING.token() != REWARD || LENS.mining() != address(MINING) || MINING.minerKey(collection, id) != key) revert WrongProtocol();
        IFabMining.Miner memory m = MINING.getMiner(key);
        if (m.circuits != collection || m.circuitId != id) revert WrongCollection();
        // The published ABI does not distinguish an irreversible loss from a recoverable inactive state.
        // Only reversible pause/quarantine and return are available for this FAB family.
        revoked = false;
        power = uint256(m.bstar) * m.mult;
        ok = power != 0 && !MINING.paused() && m.status == 1 && m.taskId != 0 && !m.optimal &&
            m.bonus == 0 && m.unverWeight == 0 && m.boostBps >= 10_000 &&
            m.mult == IFabProcessor(address(MINING)).processorMultiplier(collection) &&
            // PodMining stores hundredths of the displayed weight. Only the unboosted whole units back H.
            uint256(m.verifWeight) >= power * 100 && LENS.refsEligible(collection,id);
    }

    function harvest(address collection,uint256 id) external {
        bytes32 key = minerKey(collection,id);
        if (IERC721(collection).ownerOf(id) != msg.sender) revert OwnerOnly();
        if (MINING.token() != REWARD || LENS.mining() != address(MINING)) revert WrongProtocol();
        MINING.claim(key);
    }
}

/// Pool, immutable per-miner source and canonical share collateral adapter on X Layer.
/// The inherited bem() ABI is retained for compatibility; it points to FAB for this family.
contract FabHashratePool is HashratePool {
    address private constant FAB = 0x72F349B1Eee7833B26f8C81a8410775A4e231ed2;
    LegacyShareBridge public immutable fabShareBridge;

    error InvalidFabConfiguration();
    constructor(address ledger, address inspector, address proposer_, address approver_)
        HashratePool(FAB, inspector, proposer_, approver_)
    {
        if (block.chainid != 196 || inspector.codehash != keccak256(type(FabHashrateSource).runtimeCode) ||
            IFabHShareLedger(ledger).bem() != FAB) revert InvalidFabConfiguration();
        if (IFabHShareLedger(ledger).mining() != inspector) revert InvalidFabConfiguration();
        fabShareBridge = new LegacyShareBridge(ledger, inspector, address(this));
    }

    function configureShareBridge(address value) public override {
        if (value != address(fabShareBridge)) revert InvalidFabConfiguration();
        fabShareBridge.bindPool(address(this));
        super.configureShareBridge(value);
    }
}
