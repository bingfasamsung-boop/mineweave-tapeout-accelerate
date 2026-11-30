// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC721, IMiningSource, IOriginSource} from "contracts/MinerCustody.sol";

interface IFabMining {
    struct Miner {
        address circuits;
        uint64 circuitId;
        uint32 taskId;
        uint32 gateCount;
        uint32 stateCount;
        uint32 depth;
        uint64 area;
        uint32 mult;
        uint64 since;
        uint8 status;
        address registrant;
        uint32 nandBurn;
        uint32 latchBurn;
        uint64 bstar;
        uint64 bonus;
        bool optimal;
        uint64 commitBlock;
        uint64 firstUnusedId;
        uint64 stopBlock;
        uint128 verifWeight;
        uint128 unverWeight;
        uint256 debt;
        uint32 boostBps;
    }
    function token() external view returns (address);
    function paused() external view returns (bool);
    function minerKey(address, uint256) external pure returns (bytes32);
    function getMiner(bytes32) external view returns (Miner memory);
    function claim(bytes32) external;
}

interface IFabLens {
    function mining() external view returns (address);
    function refsEligible(address, uint256) external view returns (bool);
    function pendingLive(bytes32) external view returns (uint256);
}

/// @notice Adapter for the native FAB circuit collection and the existing per-miner vault.
contract FabMiningSource is IMiningSource, IOriginSource {
    address public constant COLLECTION = 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6;
    address public constant REWARD = 0x72F349B1Eee7833B26f8C81a8410775A4e231ed2;
    IFabMining public constant MINING = IFabMining(0x4F6A2312D80753BdAFd35DDB1Bf4BB14C43F8265);
    IFabLens public constant LENS = IFabLens(0xE566F9F6F20C19e2AfbD0BB9028A2517d55Bf5F5);

    error WrongProtocol();
    error WrongCollection();
    error OwnerOnly();

    constructor() {
        if (block.chainid != 196 || COLLECTION.code.length == 0 || REWARD.code.length == 0 ||
            MINING.token() != REWARD || LENS.mining() != address(MINING)) revert WrongProtocol();
    }

    function minerKey(address collection, uint256 id) public pure returns (bytes32) {
        if (collection != COLLECTION) revert WrongCollection();
        return keccak256(abi.encodePacked(collection, id));
    }

    function originKey(address collection, uint256 id) external pure returns (bytes32) {
        if (collection != COLLECTION) revert WrongCollection();
        return keccak256(abi.encode(uint256(196), collection, id));
    }

    function eligible(address collection, uint256 id) external view returns (bool) {
        if (collection != COLLECTION || MINING.paused() || MINING.token() != REWARD ||
            LENS.mining() != address(MINING)) return false;
        bytes32 key = minerKey(collection, id);
        if (MINING.minerKey(collection, id) != key) return false;
        IFabMining.Miner memory m = MINING.getMiner(key);
        return m.circuits == collection && m.circuitId == id && m.status == 1 &&
            m.taskId != 0 && m.verifWeight != 0 && !m.optimal && LENS.refsEligible(collection, id);
    }

    function pending(address collection, uint256 id) external view returns (uint256) {
        uint256 amount = LENS.pendingLive(minerKey(collection, id));
        if (amount == type(uint256).max) revert WrongProtocol();
        return amount;
    }

    function claim(address collection, uint256 id) external {
        bytes32 key = minerKey(collection, id);
        if (IERC721(collection).ownerOf(id) != msg.sender) revert OwnerOnly();
        if (MINING.token() != REWARD) revert WrongProtocol();
        MINING.claim(key);
    }
}
