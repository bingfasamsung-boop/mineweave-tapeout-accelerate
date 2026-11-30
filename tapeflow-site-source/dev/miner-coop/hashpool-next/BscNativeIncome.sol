// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/NativeFundedH.sol";
import "hashpool-next/BscOfficialClock.sol";
import "hashpool/BscHashrateSource.sol";

/// @notice Candidate real-source NATIVE integration only. No public deposit or governance here.
/// Parent must implement the full custody/loss/legacy/redemption policy before production release.
abstract contract BscNativeIncome is NativeFundedH {
    address internal constant BSC_BEM = 0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a;
    BscOfficialClock internal immutable nativeClock;
    BscHashrateSource internal immutable nativeInspector;
    constructor() NativeFundedH(BSC_BEM, "TapeFlow Hashrate", "H") {
        nativeClock = new BscOfficialClock(); nativeInspector = new BscHashrateSource();
    }
    function _yieldIndex() internal view override returns (uint256) { return nativeClock.storedIndex(); }
    function _checkpointYieldIndex() internal override returns (uint256) { return nativeClock.checkpoint(); }
    function _collectYield(bytes memory) internal pure override { revert("NATIVE_MARKERS_REQUIRED"); }
    function _readNative(address collection, uint256 tokenId) internal view override returns (NativeState memory s) {
        (s.weight, s.eligible,) = nativeInspector.inspect(collection, tokenId);
        IPoolMining mining = nativeInspector.MINING();
        IPoolMining.Miner memory miner = mining.getMiner(mining.minerKey(collection, tokenId));
        s.debt = miner.debt;
        // This accumulator represents VERIFIED ordinary power only; do not mix another reward lane.
        s.eligible = s.eligible && miner.unverWeight == 0;
        s.pending = nativeInspector.pending(collection, tokenId);
        s.owner = IERC721(collection).ownerOf(tokenId);
    }
    function _collectNative(address collection, uint256 tokenId) internal override { nativeInspector.harvest(collection, tokenId); }
}
