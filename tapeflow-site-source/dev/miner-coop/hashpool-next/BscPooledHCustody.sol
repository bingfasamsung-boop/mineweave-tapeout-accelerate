// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/PoolCustodyModule.sol";

interface IProductionWindowReader {
    function read(address pool, uint256 series, uint256 index) external view returns (ProductionLegacyIncome.LegacyState memory);
}

/// @notice Real BSC custody and chain-verified income. Final parent MUST supply controls,
/// loss/rescue/emergency attribution and an official loss-aware clock before release.
abstract contract BscPooledHCustody is ProductionNativeIncome, ProductionLegacyIncome, IERC721Receiver, IERC1155Receiver {
    BscOfficialClock public immutable officialClock;
    BscHashrateSource public immutable inspector;
    BscLegacyWindowReader public immutable legacyReader;
    IWindowLedger public constant legacy = IWindowLedger(0xc52b3180EE65190B1A887C3E7dc1b7ee8087804f);
    PoolCustodyModule.Store internal custody;
    error PoolNotAvailable();
    error StalePoolTerms();
    error CanonicalLedgerOnly();
    error BackingInvariant();
    constructor(address clock_, address inspector_, address reader_) ProductionNativeIncome(0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a, "TapeFlow Hashrate", "H") {
        require(block.chainid == 56 || block.chainid == 31337, "BSC_OR_LOCAL_FORK_ONLY");
        officialClock = BscOfficialClock(clock_); inspector = BscHashrateSource(inspector_); legacyReader = BscLegacyWindowReader(reader_);
        require(clock_.code.length > 0 && inspector_.code.length > 0 && reader_.code.length > 0, "MISSING_FIXED_READER");
        require(clock_.codehash == keccak256(type(BscOfficialClock).runtimeCode) && inspector_.codehash == keccak256(type(BscHashrateSource).runtimeCode), "FIXED_SOURCE_CODE_REQUIRED");
        require(address(officialClock.MINING()) == address(inspector.MINING()) && address(legacyReader.LEDGER()) == address(legacy), "SOURCE_BINDINGS");
        require(address(legacyReader.inspector().MINING()) == address(inspector.MINING()), "READER_SOURCE_BINDING");
        require(address(legacyReader.inspector()).codehash == inspector_.codehash, "READER_INSPECTOR_CODE_REQUIRED");
        officialClock.checkpoint();
    }
    function _poolAvailable() internal view virtual returns (bool);
    function _poolLossEpoch() internal view virtual returns (uint256);
    modifier livePool() { require(_poolAvailable(), PoolNotAvailable()); _; }
    modifier freshTerms(uint256 deadline, uint256 expectedLossEpoch) { require(block.timestamp <= deadline && expectedLossEpoch == _poolLossEpoch(), StalePoolTerms()); _; }
    function bem() external view returns (address) { return address(rewardToken); }
    function shareBridge() external pure returns (address) { return address(legacy); }
    function nextMiner() external view returns (uint256) { return custody.next + 1; }
    function totalBackingH() external view returns (uint256) { return custody.totalBacking; }
    function miner(uint256 id) external view returns (PoolCustodyModule.Miner memory) { return custody.miners[id]; }
    function inventoryPosition(uint256 id) external view returns (uint256 nativeId, uint256 legacyId) { return (custody.nativePosition[id], custody.legacyPosition[id]); }
    function nativeInventory(address collection, uint256 tokenId) external view returns (uint256) { return custody.nativeInventory[keccak256(abi.encode(collection, tokenId))]; }
    function legacyInventory(uint256 series) external view returns (uint256) { return custody.legacyInventory[series]; }
    function supportsInterface(bytes4 id) external pure returns (bool) { return id == type(IERC1155Receiver).interfaceId || id == type(IERC165).interfaceId; }
    function onERC721Received(address operator, address from, uint256 tokenId, bytes calldata) external returns (bytes4) { return PoolCustodyModule.receive721(custody, operator, from, tokenId); }
    function onERC1155Received(address operator, address from, uint256 id, uint256 amount, bytes calldata) external returns (bytes4) { return PoolCustodyModule.receive1155(custody, operator, from, id, amount); }
    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata) external pure returns (bytes4) { revert("NO_BATCH_ENTRY"); }
    function _collectYield(bytes memory) internal pure override { revert("CANONICAL_SOURCE_RECEIPTS_ONLY"); }
    function _readNative(address collection, uint256 tokenId) internal view override returns (NativeState memory state) {
        return PoolCustodyModule.readNative(address(inspector),collection,tokenId);
    }
    function _collectNative(address collection, uint256 tokenId) internal override { inspector.harvest(collection, tokenId); }
    function _readLegacy(address ledger, uint256 series) internal view override returns (LegacyState memory) {
        require(ledger == address(legacy), CanonicalLedgerOnly());
        return IProductionWindowReader(address(legacyReader)).read(address(this), series, officialClock.storedIndex());
    }
    function _collectLegacy(address ledger, uint256 series) internal override {
        require(ledger == address(legacy), CanonicalLedgerOnly());
        PoolCustodyModule.collectLegacy(series);
    }
    function custodyReadNative(address collection, uint256 tokenId) external view onlyIncomeSelf returns (NativeState memory) { return _readNative(collection, tokenId); }
    function custodyTrackNative(address collection, uint256 tokenId) external onlyIncomeSelf returns (uint256 id, uint256 power) { id = _trackNative(collection, tokenId); power = _nativePosition(id).weight * 1e18; }
    function custodyEndNative(uint256 id) external onlyIncomeSelf { _endNative(id); }
    function custodyEndLegacy(uint256 id) external onlyIncomeSelf { _endLegacy(id); }
    function custodyTrackLegacy(uint256 series) external onlyIncomeSelf returns (uint256, uint256) { return _trackLegacy(address(legacy), series); }
    function custodyCollectLegacy(uint256 series) external onlyIncomeSelf { _collectLegacy(address(legacy), series); }
    function custodyMint(address user, uint256 amount) external onlyIncomeSelf { _mintWithLegacyBoundary(user, amount); }
    function custodyBurn(address user, uint256 amount) external onlyIncomeSelf { _burnWithLegacyBoundary(user, amount); }
    function depositNative(address collection, uint256 tokenId, uint256 minimumH, uint256 deadline, uint256 expectedLossEpoch) external nonReentrant livePool freshTerms(deadline, expectedLossEpoch) returns (uint256 inventory, uint256 issuedH) {
        (inventory, issuedH) = PoolCustodyModule.depositNative(custody, collection, tokenId, minimumH);
        require(totalSupply() == custody.totalBacking, BackingInvariant());
    }
    function depositShares(uint256 series, uint256 quantity, uint256 minimumH, uint256 deadline, uint256 expectedLossEpoch) external nonReentrant livePool freshTerms(deadline, expectedLossEpoch) returns (uint256 inventory, uint256 issuedH) {
        (inventory, issuedH) = PoolCustodyModule.depositShares(custody, series, quantity, minimumH);
        require(totalSupply() == custody.totalBacking, BackingInvariant());
    }
    // Compatibility entry for the atomic top-up router. Router independently binds inventory,
    // maximum H, limit quote, deadline and loss epoch before it calls this no-argument delivery.
    function redeem(uint256 inventory) external nonReentrant livePool {
        PoolCustodyModule.redeemNative(custody, inventory, msg.sender, type(uint256).max);
        require(totalSupply() == custody.totalBacking, BackingInvariant());
    }
    function redeemNative(uint256 inventory, address recipient, uint256 maximumH, uint256 deadline, uint256 expectedLossEpoch) external nonReentrant livePool freshTerms(deadline, expectedLossEpoch) returns (uint256 burnedH) {
        burnedH = PoolCustodyModule.redeemNative(custody, inventory, recipient, maximumH);
        require(totalSupply() == custody.totalBacking, BackingInvariant());
    }
    function redeemShares(uint256 inventory, uint256 quantity, address recipient, uint256 maximumH, uint256 deadline, uint256 expectedLossEpoch) external nonReentrant livePool freshTerms(deadline, expectedLossEpoch) returns (uint256 burnedH) {
        burnedH = PoolCustodyModule.redeemShares(custody, inventory, quantity, recipient, maximumH);
        require(totalSupply() == custody.totalBacking, BackingInvariant());
    }
    function syncNative(uint256 id, bool collect) external nonReentrant livePool returns (uint256) { return _syncNative(id, collect); }
    function syncLegacy(uint256 id, bool collect) external nonReentrant livePool returns (uint256) { return _syncLegacy(id, collect); }
    function fundNative(uint256 id, uint256 steps) external nonReentrant returns (uint256) { return _fundNativeEpochs(id, steps); }
    function fundLegacy(uint256 id, uint256 steps) external nonReentrant returns (uint256) { return _fundLegacyEpochs(id, steps); }
    function closeEpoch() external nonReentrant livePool returns (uint256) { return _closeRewardEpoch(); }
}
