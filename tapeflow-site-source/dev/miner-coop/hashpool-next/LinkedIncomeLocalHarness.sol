// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionNativeIncome.sol";
import "hashpool-next/ProductionLegacyIncome.sol";
import "hashpool-next/ModularHLoss.sol";

/// @notice Joint synthetic accounting integration only. NOT custody, asset proof or governance.
contract LinkedIncomeLocalHarness is ProductionNativeIncome, ProductionLegacyIncome, ModularHLoss {
    error LOCAL_TEST_CHAIN_ONLY();
    error TESTER_ONLY();
    error LOSS_IN_PROGRESS();
    error TEST_CLOCK_UNAVAILABLE();
    error TEST_LOSS_CONTEXT_REPLAY();
    error TEST_NATIVE_UNAVAILABLE();
    error TEST_LEGACY_UNAVAILABLE();
    using SafeERC20 for IERC20;
    address public immutable tester;
    uint256 public liveIndex;
    bool public brokenNative;
    bool public brokenLegacy;
    bool public brokenClock;
    uint256 public nativeCollections;
    uint256 public legacyCollections;
    mapping(bytes32 => NativeState) private nativeStates;
    mapping(bytes32 => LegacyState) private legacyStates;
    mapping(bytes32 => uint256) private legacyCollectionAmounts;
    mapping(bytes32 => bool) private usedLossContexts;
    constructor(address token) ProductionNativeIncome(token, "LOCAL TEST joint income", "TEST-H") {
        require(block.chainid == 31337, LOCAL_TEST_CHAIN_ONLY()); tester = msg.sender;
    }
    modifier onlyTester() { require(msg.sender == tester, TESTER_ONLY()); _; }
    modifier noLoss() { require(!lossActive(), LOSS_IN_PROGRESS()); _; }
    function bem() external view returns (address) { return address(rewardToken); }
    function paused() external view returns (bool) { return lossActive(); }
    function _yieldIndex() internal view override returns (uint256) {
        if (lossActive()) return _frozenLossIndex(); require(!brokenClock, TEST_CLOCK_UNAVAILABLE()); return liveIndex;
    }
    function _otherHMovementAllowed() internal pure override returns (bool) { return true; }
    function _assertBackingLoss(uint256, bytes32 context, uint256, uint256) internal view override {
        require(!usedLossContexts[context], TEST_LOSS_CONTEXT_REPLAY());
    }
    function _collectYield(bytes memory) internal pure override { revert("SOURCE_MARKERS_ONLY"); }
    function _readNative(address collection, uint256 tokenId) internal view override returns (NativeState memory s) {
        require(!brokenNative, TEST_NATIVE_UNAVAILABLE()); s = nativeStates[keccak256(abi.encode(collection, tokenId))];
        s.pending = Math.mulDiv(s.weight, liveIndex, SOURCE_ACC) - s.debt;
    }
    function _collectNative(address collection, uint256 tokenId) internal override {
        NativeState storage s = nativeStates[keccak256(abi.encode(collection, tokenId))];
        uint256 next = Math.mulDiv(s.weight, liveIndex, SOURCE_ACC); nativeCollections++;
        rewardToken.safeTransferFrom(tester, address(this), next - s.debt); s.debt = next;
    }
    function _readLegacy(address ledger, uint256 series) internal view override returns (LegacyState memory) {
        require(!brokenLegacy, TEST_LEGACY_UNAVAILABLE()); return legacyStates[keccak256(abi.encode(ledger, series))];
    }
    function _collectLegacy(address ledger, uint256 series) internal override {
        bytes32 key = keccak256(abi.encode(ledger, series)); uint256 amount = legacyCollectionAmounts[key]; legacyCollections++;
        if (amount > 0) { rewardToken.safeTransferFrom(tester, address(this), amount); legacyStates[key].paidToPool += amount; legacyCollectionAmounts[key] = 0; }
    }
    function configureTest(uint256 index, bool nativeBroken, bool legacyBroken, bool clockBroken) external onlyTester {
        liveIndex = index; brokenNative = nativeBroken; brokenLegacy = legacyBroken; brokenClock = clockBroken;
    }
    function setNativeState(address collection, uint256 tokenId, uint256 weight, uint256 debt) external onlyTester {
        nativeStates[keccak256(abi.encode(collection, tokenId))] = NativeState(weight, debt, 0, address(this), true);
    }
    function setLegacyState(address ledger, uint256 series, LegacyState calldata s) external onlyTester { legacyStates[keccak256(abi.encode(ledger, series))] = s; }
    function setLegacyCollection(address ledger, uint256 series, uint256 amount) external onlyTester { legacyCollectionAmounts[keccak256(abi.encode(ledger, series))] = amount; }
    function enterNativeTest(address collection, uint256 tokenId, address user) external onlyTester nonReentrant noLoss returns (uint256 id) {
        id = _trackNative(collection, tokenId); _mintWithLegacyBoundary(user, _nativePosition(id).weight * 1e18);
    }
    function enterLegacyTest(address ledger, uint256 series, address user) external onlyTester nonReentrant noLoss returns (uint256 id) {
        uint256 power; (id, power) = _trackLegacy(ledger, series); _mintWithLegacyBoundary(user, power);
    }
    function endNativeTest(uint256 id, address user) external onlyTester nonReentrant noLoss {
        _endNative(id); _burnWithLegacyBoundary(user, _nativePosition(id).weight * 1e18);
    }
    function endLegacyTest(uint256 id, address user) external onlyTester nonReentrant noLoss {
        _endLegacy(id); LegacyPosition storage p = _legacyPosition(id); _burnWithLegacyBoundary(user, Math.mulDiv(p.wholePower * 1e18, p.quantity, p.totalShares));
    }
    function syncNative(uint256 id, bool collect) external nonReentrant noLoss returns (uint256) { return _syncNative(id, collect); }
    function syncLegacy(uint256 id, bool collect) external nonReentrant noLoss returns (uint256) { return _syncLegacy(id, collect); }
    function fundNative(uint256 id, uint256 steps) external nonReentrant returns (uint256) { return _fundNativeEpochs(id, steps); }
    function fundLegacy(uint256 id, uint256 steps) external nonReentrant returns (uint256) { return _fundLegacyEpochs(id, steps); }
    function closeTest() external nonReentrant noLoss { _closeRewardEpoch(); }
    function startLossTest(uint256 amount, bytes32 context) external onlyTester nonReentrant {
        _startVerifiedLoss(amount, context); usedLossContexts[context] = true;
    }
}
