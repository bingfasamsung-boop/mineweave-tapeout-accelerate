// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/BscNativeIncome.sol";

/// @dev Local real-source proof, NOT the complete production custody contract. No mainnet deployment.
contract BscNativeIncomeLocalHarness is BscNativeIncome, IERC721Receiver {
    bool private expecting;
    address private expectedCollection;
    uint256 private expectedId;
    constructor() { require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); }
    function _ownershipChangeAllowed() internal pure override returns (bool) { return true; }
    function onERC721Received(address operator, address, uint256 tokenId, bytes calldata) external returns (bytes4) {
        require(expecting && operator == address(this) && msg.sender == expectedCollection && tokenId == expectedId, "EXPECTED_LOCAL_NFT");
        expecting = false; return this.onERC721Received.selector;
    }
    function depositNative(address collection, uint256 tokenId) external nonReentrant returns (uint256 id) {
        require(IERC721(collection).ownerOf(tokenId) == msg.sender, "LOCAL_OWNER_ONLY");
        nativeClock.checkpoint();
        // Permissionless claim pays the OLD physical owner, before custody and new H are created.
        uint256 priorPending = nativeInspector.pending(collection, tokenId);
        if (priorPending > 0) {
            IPoolMining mining = nativeInspector.MINING(); bytes32 key = mining.minerKey(collection, tokenId);
            uint256 beforeCash = rewardToken.balanceOf(msg.sender); uint256 beforeDebt = mining.getMiner(key).debt;
            mining.claim(key);
            require(rewardToken.balanceOf(msg.sender) - beforeCash == priorPending && mining.getMiner(key).debt - beforeDebt == priorPending, "PRE_ENTRY_EXACT_PAYMENT");
        }
        expecting = true; expectedCollection = collection; expectedId = tokenId;
        IERC721(collection).safeTransferFrom(msg.sender, address(this), tokenId);
        require(!expecting && IERC721(collection).ownerOf(tokenId) == address(this), "LOCAL_CUSTODY_PROOF");
        id = _trackNative(collection, tokenId); _mint(msg.sender, nativePositions[id].weight * 1e18);
    }
    function sync(uint256 id, bool collect) external nonReentrant returns (uint256) { return _syncNative(id, collect); }
    function fundNative(uint256 id, uint256 steps) external nonReentrant returns (uint256) { return _fundNativeEpochs(id, steps); }
    function close() external nonReentrant returns (uint256) { return _closeRewardEpoch(); }
    function redeemNative(uint256 id) external nonReentrant {
        _endNative(id); NativePosition storage p = nativePositions[id]; _burn(msg.sender, p.weight * 1e18);
        IERC721(p.collection).safeTransferFrom(address(this), msg.sender, p.tokenId);
    }
}
