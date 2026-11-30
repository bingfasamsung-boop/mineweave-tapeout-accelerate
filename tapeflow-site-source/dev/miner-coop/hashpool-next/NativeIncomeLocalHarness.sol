// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/NativeFundedH.sol";

/// @dev LOCAL synthetic source and unsafe test controls. Never a production H pool.
contract NativeIncomeLocalHarness is NativeFundedH {
    using SafeERC20 for IERC20;
    address public immutable tester;
    uint256 public sourceIndex;
    bool public movementPaused;
    bool public brokenSource;
    mapping(bytes32 => NativeState) private states;
    modifier onlyTester() { require(msg.sender == tester, "TESTER_ONLY"); _; }
    constructor(address token) NativeFundedH(token, "LOCAL native H", "testH") {
        require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); tester = msg.sender;
    }
    function _yieldIndex() internal view override returns (uint256) { require(!brokenSource, "SOURCE_BROKEN"); return sourceIndex; }
    function _ownershipChangeAllowed() internal view override returns (bool) { return !movementPaused; }
    function _collectYield(bytes memory) internal pure override { revert("NO_ARBITRARY_CAPTURE"); }
    function _readNative(address collection, uint256 id) internal view override returns (NativeState memory) {
        require(!brokenSource, "SOURCE_BROKEN"); NativeState memory s = states[keccak256(abi.encode(collection, id))];
        s.pending = Math.mulDiv(s.weight, sourceIndex, SOURCE_ACC) - s.debt; return s;
    }
    function _collectNative(address collection, uint256 id) internal override {
        NativeState storage s = states[keccak256(abi.encode(collection, id))]; uint256 next = Math.mulDiv(s.weight, sourceIndex, SOURCE_ACC);
        rewardToken.safeTransferFrom(tester, address(this), next - s.debt); s.debt = next;
    }
    function setIndex(uint256 value) external onlyTester { sourceIndex = value; }
    function setBroken(bool value) external onlyTester { brokenSource = value; }
    function setState(address collection, uint256 id, uint256 weight, uint256 debt, address owner, bool eligible) external onlyTester {
        states[keccak256(abi.encode(collection, id))] = NativeState(weight, debt, 0, owner, eligible);
    }
    function depositTest(address collection, uint256 tokenId, address user) external onlyTester returns (uint256 id) {
        id = _trackNative(collection, tokenId); _mint(user, nativePositions[id].weight * 1e18);
    }
    function externalClaimTest(address collection, uint256 id) external { _collectNative(collection, id); }
    function sync(uint256 id, bool collect) external nonReentrant returns (uint256) { return _syncNative(id, collect); }
    function fundNative(uint256 id, uint256 steps) external nonReentrant returns (uint256) { return _fundNativeEpochs(id, steps); }
    function close() external nonReentrant returns (uint256) { return _closeRewardEpoch(); }
    function endTest(uint256 id, address user) external onlyTester nonReentrant { _endNative(id); _burn(user, nativePositions[id].weight * 1e18); }
}
