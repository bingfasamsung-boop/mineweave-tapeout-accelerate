// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionEmergencyIncome.sol";

/// @notice Synthetic source and proof switches. NOT a mainnet pool, verifier or custody contract.
contract LinkedEmergencyIncomeLocalHarness is ProductionEmergencyIncome {
    using SafeERC20 for IERC20;
    address public immutable tester;
    uint256 public testIndex;
    bool public testReady;
    bool public testPrimaryUnavailable = true;
    bool public testClockBroken;
    constructor(address bem_, uint256 delay_, uint256 lifetime_, uint256 cashLimit_)
        FundedHRewards(bem_, "LOCAL TEST emergency H", "TEST-H")
        ProductionEmergencyIncome(delay_, lifetime_, cashLimit_) {
        require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); tester = msg.sender;
    }
    modifier onlyTester() { require(msg.sender == tester, "TESTER_ONLY"); _; }
    function _yieldIndex() internal view override returns (uint256) { require(!testClockBroken, "TEST_CLOCK_UNAVAILABLE"); return testIndex; }
    function _ownershipChangeAllowed() internal pure override returns (bool) { return true; }
    function _collectYield(bytes memory context) internal override { rewardToken.safeTransferFrom(msg.sender, address(this), abi.decode(context, (uint256))); }
    function _emergencyIntegrationReady() internal view override returns (bool) { return testReady; }
    function _primaryAttributionUnavailable(bytes32) internal view override returns (bool) { return testPrimaryUnavailable; }
    function setTestState(uint256 index, bool ready, bool unavailable, bool broken) external onlyTester { testIndex = index; testReady = ready; testPrimaryUnavailable = unavailable; testClockBroken = broken; }
    function mintTest(address user, uint256 amount) external onlyTester nonReentrant { _mint(user, amount); }
    function closeTest() external onlyTester nonReentrant { _closeRewardEpoch(); }
    function captureTest(bytes32 receipt, uint256 amount) external onlyTester nonReentrant { _captureRewardCash(receipt, abi.encode(amount)); }
    function registerTest(bytes32 receipt, address source, bytes32 identity, bytes32 asset, uint256 earliest, uint256 latest, bytes32 evidence) external onlyTester nonReentrant {
        _registerUnresolvedIncome(receipt, source, identity, asset, earliest, latest, evidence);
    }
    function primaryProofTest(bytes32 receipt, uint256[] calldata ids, uint256[] calldata amounts, bytes32 evidence) external onlyTester nonReentrant {
        _resolveIncomeByChainProof(receipt, ids, amounts, evidence);
    }
    function allocateOutsideTest(bytes32 receipt, uint256[] calldata ids, uint256[] calldata amounts) external onlyTester nonReentrant {
        _allocateRewardCash(receipt, ids, amounts);
    }
}
