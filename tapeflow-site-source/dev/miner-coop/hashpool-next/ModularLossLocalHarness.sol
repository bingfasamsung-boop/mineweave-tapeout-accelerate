// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ModularHLoss.sol";

/// @notice Synthetic clock/backing proof. LOCAL ONLY; the module has no production authority.
contract ModularLossLocalHarness is ModularHLoss {
    using SafeERC20 for IERC20;
    address public immutable tester;
    uint256 public liveIndex;
    bool public clockBroken;
    bool public testProofValid = true;
    bool public testMovementAllowed = true;
    bool public incorrectlyUseLiveClock;
    mapping(bytes32 => bool) private usedContexts;
    constructor(address bem_) FundedHRewards(bem_, "LOCAL TEST modular loss", "TEST-H") {
        require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); tester = msg.sender;
    }
    modifier onlyTester() { require(msg.sender == tester, "TESTER_ONLY"); _; }
    function _yieldIndex() internal view override returns (uint256) {
        if (lossActive() && !incorrectlyUseLiveClock) return _frozenLossIndex();
        require(!clockBroken, "TEST_CLOCK_UNAVAILABLE"); return liveIndex;
    }
    function _assertBackingLoss(uint256, bytes32 context, uint256, uint256) internal view override {
        require(testProofValid && !usedContexts[context], "TEST_LOSS_PROOF_REQUIRED");
    }
    function _otherHMovementAllowed() internal view override returns (bool) { return testMovementAllowed; }
    function _collectYield(bytes memory data) internal override { rewardToken.safeTransferFrom(msg.sender, address(this), abi.decode(data, (uint256))); }
    function configureTest(uint256 index, bool broken, bool proof, bool movement, bool wrongClock) external onlyTester {
        liveIndex = index; clockBroken = broken; testProofValid = proof;
        testMovementAllowed = movement; incorrectlyUseLiveClock = wrongClock;
    }
    function mintTest(address user, uint256 amount) external onlyTester nonReentrant { _mint(user, amount); }
    function burnTest(address user, uint256 amount) external onlyTester nonReentrant { _burn(user, amount); }
    function startLossTest(uint256 amount, bytes32 context) external onlyTester nonReentrant {
        _startVerifiedLoss(amount, context); usedContexts[context] = true;
    }
    function closeTest() external onlyTester nonReentrant { _closeRewardEpoch(); }
    function fundTest(bytes32 receipt, uint256 amount, uint256[] calldata ids, uint256[] calldata amounts) external onlyTester nonReentrant {
        _captureRewardCash(receipt, abi.encode(amount)); _allocateRewardCash(receipt, ids, amounts);
    }
    function losses(uint256 id) external view returns (BoundedHLossModule.LossSession memory) { return lossModule.session(id); }
    function lossAccountProcessed(uint256 id, address user) external view returns (bool) { return lossModule.accountProcessed(id, user); }
}
