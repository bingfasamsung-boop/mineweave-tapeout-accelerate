// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IOfficialGlobalClock {
    function poke() external;
    function accVerif() external view returns (uint256);
    function lastUpdate() external view returns (uint64);
    function paused() external view returns (bool);
}

/// @notice Candidate clock: invokes the official permissionless GLOBAL checkpoint, never a miner claim.
/// @dev Runtime pin checks the proxy shell only. Deployment/read-side gates MUST independently pin its
/// implementation slot and runtime. A proxy upgrade is an external dependency risk, not immutability.
contract BscOfficialClock {
    IOfficialGlobalClock public constant MINING = IOfficialGlobalClock(0x7E2E0DC66a3bD9103E69b766afA62d9f7b697b46);
    bytes32 public constant PROXY_HASH = 0xed6b710a769987f50494d713f278817992e3266e45898a990be878efc2fcbbce;
    uint256 public constant POKE_GAS = 200000;
    uint256 public constant MAX_INDEX = 1e44;

    constructor() { _bindings(); }
    function _bindings() private view {
        require(block.chainid == 56 || block.chainid == 31337, "BSC_OR_LOCAL_FORK_ONLY");
        require(address(MINING).codehash == PROXY_HASH, "OFFICIAL_PROXY_CHANGED");
        require(!MINING.paused(), "OFFICIAL_SOURCE_PAUSED");
    }
    function storedIndex() external view returns (uint256 index) {
        _bindings(); index = MINING.accVerif(); require(index <= MAX_INDEX, "INDEX_RANGE");
    }
    function checkpoint() external returns (uint256 index) {
        _bindings();
        uint256 beforeIndex = MINING.accVerif();
        // Explicit bounded call. No keys, NFT list, caller-entered index, cash or approvals are accepted.
        (bool ok, bytes memory result) = address(MINING).call{gas:POKE_GAS}(abi.encodeCall(IOfficialGlobalClock.poke, ()));
        require(ok && result.length == 0, "OFFICIAL_CHECKPOINT_UNAVAILABLE");
        require(!MINING.paused() && MINING.lastUpdate() == block.timestamp, "OFFICIAL_INDEX_NOT_CURRENT");
        index = MINING.accVerif();
        require(index >= beforeIndex && index <= MAX_INDEX, "INVALID_OFFICIAL_INDEX");
    }
}
