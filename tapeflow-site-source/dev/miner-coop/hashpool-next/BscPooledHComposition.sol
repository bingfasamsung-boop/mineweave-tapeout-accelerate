// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/BscPooledHCore.sol";
import "hashpool-next/ProductionEmergencyIncome.sol";

/// @notice Complete accounting-code composition, not final governance/source-failure integration.
/// Fixed libraries and immutable noncustodial loss work module; same root holds assets and BEM.
abstract contract BscPooledHComposition is BscPooledHCore, ProductionEmergencyIncome {
    constructor(address clock_, address inspector_, address reader_)
        BscPooledHCore(clock_, inspector_, reader_)
        ProductionEmergencyIncome(86400,604800,1000000000) {}
    function _checkpointYieldIndex() internal override(BscPooledHCore,FundedHRewards) returns(uint256) { return BscPooledHCore._checkpointYieldIndex(); }
}
