// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/BscPooledHCustody.sol";

/// @dev Genuine BSC custody with linked income, LOCAL fork only. No production controls.
contract BscPooledHCustodyLocalHarness is BscPooledHCustody {
    constructor(address clock_, address inspector_, address reader_) BscPooledHCustody(clock_, inspector_, reader_) { require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); }
    function _yieldIndex() internal view override returns (uint256) { return officialClock.storedIndex(); }
    function _checkpointYieldIndex() internal override returns (uint256) { return officialClock.checkpoint(); }
    function _ownershipChangeAllowed() internal pure override returns (bool) { return true; }
    function _poolAvailable() internal pure override returns (bool) { return true; }
    function _poolLossEpoch() internal pure override returns (uint256) { return 0; }
    function paused() external pure returns (bool) { return false; }
    function lossEpoch() external pure returns (uint256) { return 0; }
}
