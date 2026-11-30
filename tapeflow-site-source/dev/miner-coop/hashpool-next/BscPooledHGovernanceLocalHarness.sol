// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionPoolGovernance.sol";
/// @notice Local fork only. REAL immutable safety controller and canonical loss reader.
/// Emergency attribution/rescue intentionally unavailable; not a mainnet deployment target.
contract BscPooledHGovernanceLocalHarness is ProductionPoolGovernance {
    constructor(address clock_,address inspector_,address reader_) ProductionPoolGovernance(clock_,inspector_,reader_) { require(block.chainid==31337,"LOCAL_TEST_CHAIN_ONLY"); }
}
