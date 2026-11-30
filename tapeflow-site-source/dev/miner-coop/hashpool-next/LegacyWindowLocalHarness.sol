// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/LegacyWindowIncome.sol";

/// @notice Synthetic source state only. No real legacy cash/source proof or production custody.
contract LegacyWindowLocalHarness is LegacyWindowIncome {
    using SafeERC20 for IERC20;
    address public immutable tester;
    uint256 public testIndex;
    bool public testBroken;
    bool public testLegacyBroken;
    mapping(bytes32 => LegacyState) private testStates;
    mapping(bytes32 => uint256) public directCollection;
    mapping(bytes32 => uint256) public readCount;
    uint256 public collectCount;
    constructor(address bem_) FundedHRewards(bem_, "LOCAL TEST legacy windows", "TEST-H") {
        require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); tester = msg.sender;
    }
    modifier onlyTester() { require(msg.sender == tester, "TESTER_ONLY"); _; }
    function _yieldIndex() internal view override returns (uint256) { require(!testBroken, "TEST_CLOCK_UNAVAILABLE"); return testIndex; }
    function _ownershipChangeAllowed() internal pure override returns (bool) { return true; }
    function _collectYield(bytes memory) internal pure override { revert("LEGACY_PAID_MARKERS_ONLY"); }
    function _readLegacy(address ledger, uint256 series) internal view override returns (LegacyState memory) { require(!testLegacyBroken, "TEST_SOURCE_UNAVAILABLE"); return testStates[keccak256(abi.encode(ledger, series))]; }
    function _collectLegacy(address ledger, uint256 series) internal override {
        bytes32 key = keccak256(abi.encode(ledger, series)); uint256 amount = directCollection[key]; collectCount++;
        if (amount > 0) {
            rewardToken.safeTransferFrom(tester, address(this), amount);
            testStates[key].paidToPool += amount; directCollection[key] = 0;
        }
    }
    function setState(address ledger, uint256 series, LegacyState calldata state) external onlyTester { testStates[keccak256(abi.encode(ledger, series))] = state; }
    function setCollection(address ledger, uint256 series, uint256 amount) external onlyTester { directCollection[keccak256(abi.encode(ledger, series))] = amount; }
    function tick(uint256 index, bool broken) external onlyTester { testIndex = index; testBroken = broken; }
    function breakLegacyTest(bool broken) external onlyTester { testLegacyBroken = broken; }
    function enter(address ledger, uint256 series, address user) external onlyTester nonReentrant returns (uint256 id) { uint256 power; (id, power) = _trackLegacy(ledger, series); _mintWithLegacyBoundary(user, power); }
    function sync(uint256 id, bool collect) external nonReentrant returns (uint256) { return _syncLegacy(id, collect); }
    function fundLegacy(uint256 id, uint256 steps) external nonReentrant returns (uint256) { return _fundLegacyEpochs(id, steps); }
    function endTest(uint256 id, address holder) external onlyTester nonReentrant {
        _endLegacy(id); LegacyPosition storage p = legacyPositions[id];
        _burnWithLegacyBoundary(holder, Math.mulDiv(p.wholePower * 1e18, p.quantity, p.totalShares));
    }
    function mintOtherTest(address user, uint256 power) external onlyTester nonReentrant { _mintWithLegacyBoundary(user, power); }
    function burnOtherTest(address user, uint256 power) external onlyTester nonReentrant { _burnWithLegacyBoundary(user, power); }
    function closeTest() external nonReentrant { _closeRewardEpoch(); }
}
