// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionPoolEmergency.sol";
import "hashpool-next/PoolEmergencySourceModule.sol";
import "hashpool-next/NativeSettlementModule.sol";
/// @notice Concrete BSC candidate. NOT release approval: the full pinned deployment, worker,
/// wallet/UI, tests and receipts must pass the separate full-mainnet acceptance process.
/// No tester, mutable module/source/actor address, arbitrary call, confiscation or H mint key.
contract BscPooledH is ProductionPoolEmergency {
    PoolEmergencySourceModule.Store private sourceReviews;
    NativeSettlementModule.Store private fullySettled;
    uint256 public checkpointSerial;
    constructor(address clock_,address inspector_,address reader_) ProductionPoolEmergency(clock_,inspector_,reader_) {}
    function _safetyLossAllowed() internal view override returns(bool) { return sourceReviews.activeInventory==0; }
    function _safetyResumeAllowed() internal view override returns(bool) { return sourceReviews.activeInventory==0; }
    function _primaryEmergencyUnavailable(bytes32 receipt) internal view override returns(bool) { return PoolEmergencySourceModule.unavailable(sourceReviews,receipt); }
    function reviewReceipt(uint256 inventory) external view returns(bytes32) { return sourceReviews.reviews[inventory].receipt; }
    function activeSourceReview() external view returns(uint256) { return sourceReviews.activeInventory; }
    function collectNativeOrReview(uint256 inventory) external nonReentrant livePool returns(bytes32) { return PoolEmergencySourceModule.collect(sourceReviews,custody,nativeStore,inventory); }
    function restoreReviewedNative(uint256 inventory) external nonReentrant returns(uint256 cash) { require(controllerPaused&&!lossActive(),SafetyUnavailable());cash=PoolEmergencySourceModule.restore(sourceReviews,custody,inventory);++safetyRevision; }
    function emergencyFreeze() external onlyIncomeSelf { controllerPaused=true;++safetyRevision; }
    function emergencySyncNative(uint256 id,bool collect) external onlyIncomeSelf returns(uint256) { return _syncNative(id,collect); }
    function _checkpointYieldIndex() internal virtual override returns(uint256 index) { index=super._checkpointYieldIndex();++checkpointSerial; }
    function _syncNative(uint256 id,bool collect) internal override returns(uint256 cash) {
        cash=super._syncNative(id,collect);NativeSettlementModule.record(fullySettled,nativeStore,id,officialClock.storedIndex());
    }
    function staticNativeOwners(uint256 id,uint256 debt) external view returns(bool proved,uint256 index) {
        return NativeSettlementModule.staticOwners(fullySettled,id,debt,checkpointSerial);
    }
}
