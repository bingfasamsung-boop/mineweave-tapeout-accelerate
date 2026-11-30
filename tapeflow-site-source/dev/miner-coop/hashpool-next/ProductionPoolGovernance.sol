// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/BscPooledHCore.sol";
import "hashpool-next/BscPoolSafetyController.sol";
import "hashpool-next/PoolLifecycleModule.sol";
import "hashpool-next/PoolNativeRescueModule.sol";

/// @notice Genuine two-controller pause/resume and canonical settled-source write-off.
/// Still abstract: final emergency collector and custody rescue/recovery are NOT tester hooks.
abstract contract ProductionPoolGovernance is BscPooledHCore {
    BscPoolSafetyController public immutable safetyController;
    PoolLifecycleModule.Store private lifecycle;
    PoolNativeRescueModule.Store private rescues;
    uint256 internal safetyRevision;
    error FixedSafetyControllerOnly(); error SafetyUnavailable();
    constructor(address clock_,address inspector_,address reader_) BscPooledHCore(clock_,inspector_,reader_) {
        safetyController=new BscPoolSafetyController(address(this));
    }
    modifier onlySafety() { require(msg.sender==address(safetyController),FixedSafetyControllerOnly());_; }
    function _safetyLossAllowed() internal view virtual returns(bool) { return true; }
    function _safetyResumeAllowed() internal view virtual returns(bool) { return true; }
    function safetyPause(bool value) external onlySafety nonReentrant {
        if(!value)require(!lossActive()&&_safetyResumeAllowed()&&totalSupply()==custody.totalBacking,SafetyUnavailable());
        controllerPaused=value;++safetyRevision;
    }
    function safetyCheckpoint() external onlySafety nonReentrant { require(controllerPaused&&!lossActive(),SafetyUnavailable());officialClock.checkpoint(); }
    function safetyState() external view returns(bytes32 state,uint256 inventoryEnd) {
        require(controllerPaused&&!lossActive()&&totalSupply()==custody.totalBacking,SafetyUnavailable());
        inventoryEnd=custody.next+1;
        state=keccak256(abi.encode(block.chainid,address(this),inventoryEnd,custody.totalBacking,totalSupply(),lossModule.lossEpoch(),safetyRevision));
    }
    function safetyCheckInventory(uint256 id) external view onlySafety { require(id>0&&id<=custody.next,SafetyUnavailable());PoolLifecycleModule.checkInventory(custody,id,officialClock.storedIndex()); }
    function safetyLossContext(uint256 inventory) external view returns(bytes32) {
        require(controllerPaused&&!lossActive(),SafetyUnavailable());return PoolLifecycleModule.context(custody,inventory);
    }
    function safetyStartLoss(uint256 inventory,bytes32 context) external onlySafety nonReentrant {
        require(controllerPaused&&!lossActive()&&_safetyLossAllowed()&&totalSupply()==custody.totalBacking,SafetyUnavailable());PoolLifecycleModule.beginLoss(lifecycle,custody,nativeStore,legacyStore,inventory,context);
    }
    function safetyRescueContext(uint256 inventory,address destination) external view returns(bytes32) { require(controllerPaused&&!lossActive(),SafetyUnavailable());return PoolNativeRescueModule.context(custody,inventory,destination); }
    function safetyEvacuate(uint256 inventory,address destination,bytes32 context) external onlySafety nonReentrant { require(controllerPaused&&!lossActive(),SafetyUnavailable());PoolNativeRescueModule.evacuate(rescues,custody,inventory,destination,context);++safetyRevision; }
    function nativeRescue(uint256 inventory) external view returns(PoolNativeRescueModule.Rescue memory) { return rescues.items[inventory]; }
    function restoreRescuedNative(uint256 inventory) external nonReentrant returns(uint256 amount) { require(controllerPaused&&!lossActive(),SafetyUnavailable());amount=PoolNativeRescueModule.restore(rescues,custody,inventory);++safetyRevision; }
    function rescueSyncNative(uint256 position) external onlyIncomeSelf returns(uint256) { return _syncNative(position,false); }
    function _assertBackingLoss(uint256 amount,bytes32 context,uint256 index,uint256 supply) internal view override { PoolLifecycleModule.assertPending(lifecycle,amount,context,index,supply); }
    function lifecycleStartLoss(uint256 amount,bytes32 context) external onlyIncomeSelf { _startVerifiedLoss(amount,context); }
    function recoverRetiredLegacyCash(uint256 inventory) external nonReentrant returns(uint256) { return PoolLifecycleModule.recoverLegacy(custody,legacyStore,inventory); }
}
