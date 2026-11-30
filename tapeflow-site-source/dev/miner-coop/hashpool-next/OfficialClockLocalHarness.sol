// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/FundedHRewards.sol";
import "hashpool-next/BscOfficialClock.sol";

/// @notice Local integration harness only. No custody or deployable production mint authority.
contract OfficialClockLocalHarness is FundedHRewards {
    BscOfficialClock public immutable clock;
    constructor(address bem_, address clock_) FundedHRewards(bem_, "LOCAL OFFICIAL CLOCK H", "TEST-H") {
        require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); clock = BscOfficialClock(clock_);
    }
    function _yieldIndex() internal view override returns (uint256) { return clock.storedIndex(); }
    function _checkpointYieldIndex() internal override returns (uint256) { return clock.checkpoint(); }
    function _ownershipChangeAllowed() internal pure override returns (bool) { return true; }
    function _collectYield(bytes memory) internal pure override { revert("NO_CUSTODY_IN_HARNESS"); }
    function mint(address user, uint256 amount) external nonReentrant { _mint(user, amount); }
    function close() external nonReentrant { _closeRewardEpoch(); }
}
