// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/PoolLifecycleModule.sol";
import "hashpool-next/BscEmergencyIncomeController.sol";
interface IPoolEmergencySourceBridge {
    function emergencyController() external view returns(address);
    function emergencyFreeze() external;
    function emergencySyncNative(uint256 id,bool collect) external returns(uint256);
    function lossEpoch() external view returns(uint256);
    function staticNativeOwners(uint256 id,uint256 debt) external view returns(bool,uint256);
}
/// @notice Genuine native cash anomaly guard. No operator nonce, arbitrary money, RPC-error
/// assertion or controller-selected asset/window is accepted. Healthy index accounting always
/// takes the primary path. Backup is possible ONLY after an exact canonical positive claim
/// whose paid marker remains inconsistent with the current official-index model.
library PoolEmergencySourceModule {
    struct Review {
        uint256 inventory; uint256 position; uint256 weight; uint256 beforeDebt; uint256 afterDebt;
        uint256 earliest; uint256 latest; uint256 supply; uint256 lossEpoch; bytes32 receipt; bool open; bool primaryResolved;
    }
    struct Store { uint256 activeInventory; mapping(uint256=>Review) reviews; mapping(bytes32=>uint256) receiptInventory; }
    event NativeSourceReview(uint256 indexed inventory,bytes32 indexed receipt,uint256 beforeDebt,uint256 afterDebt,uint256 earliest,uint256 latest);
    event NativeSourceReviewClosed(uint256 indexed inventory,uint256 newPosition,uint256 followUpCash);
    error SourceReviewUnavailable(); error SourceClaimNotExact(); error SourceModelUnrecovered();
    function _root() private view returns(IPoolEmergencySourceBridge) { return IPoolEmergencySourceBridge(address(this)); }
    function _income() private view returns(IProductionIncomeCore) { return IProductionIncomeCore(address(this)); }
    function _native() private view returns(IPoolLifecycleBridge) { return IPoolLifecycleBridge(address(this)); }
    function _policy() private view returns(BscEmergencyIncomeController) { return BscEmergencyIncomeController(_root().emergencyController()); }
    function unavailable(Store storage s,bytes32 receipt) public view returns(bool) {
        uint256 id=s.receiptInventory[receipt];Review storage r=s.reviews[id];
        return id!=0&&r.open&&!r.primaryResolved&&r.receipt==receipt&&r.afterDebt!=Math.mulDiv(r.weight,r.latest,1e27);
    }
    function collect(Store storage s,PoolCustodyModule.Store storage custody,NativeIncomeModule.Store storage nativeData,uint256 inventory) public returns(bytes32 receipt) {
        require(s.activeInventory==0,SourceReviewUnavailable());
        PoolCustodyModule.Miner storage m=custody.miners[inventory];uint256 id=custody.nativePosition[inventory];
        ProductionNativeIncome.NativePosition memory p=_native().nativePositions(id);
        require(m.active&&!m.quarantined&&!m.writtenOff&&p.active&&p.collection==m.collection&&p.tokenId==m.tokenId&&p.weight*1e18==m.power,SourceReviewUnavailable());
        uint256 index=_income().moduleCheckpoint();ProductionNativeIncome.NativeState memory beforeState=IPoolCustodyBridge(address(this)).custodyReadNative(m.collection,m.tokenId);
        require(beforeState.owner==address(this)&&beforeState.eligible&&beforeState.weight==p.weight&&beforeState.debt>=p.recognizedDebt,SourceReviewUnavailable());
        uint256 modeled=Math.mulDiv(p.weight,index,1e27);
        if(beforeState.debt<=modeled&&beforeState.pending==modeled-beforeState.debt){_root().emergencySyncNative(id,true);return bytes32(0);}
        // No unknown pre-existing debt, donation or caller-supplied amount can create a case.
        require(beforeState.debt==p.recognizedDebt&&beforeState.pending>0,SourceReviewUnavailable());
        IERC20 token=IERC20(_income().rewardToken());uint256 beforeCash=token.balanceOf(address(this));
        IProductionNativeBridge(address(this)).moduleCollectNative(m.collection,m.tokenId);
        require(_income().moduleCheckpoint()==index,SourceClaimNotExact());
        ProductionNativeIncome.NativeState memory afterState=IPoolCustodyBridge(address(this)).custodyReadNative(m.collection,m.tokenId);
        require(afterState.owner==address(this)&&afterState.eligible&&afterState.weight==p.weight&&afterState.pending==0&&afterState.debt>beforeState.debt,SourceClaimNotExact());
        uint256 cash=afterState.debt-beforeState.debt;require(token.balanceOf(address(this))>=beforeCash&&token.balanceOf(address(this))-beforeCash==cash,SourceClaimNotExact());
        // A transient pending-view mismatch that resolves into a proved exact paid endpoint is
        // PRIMARY income, not an opportunity to turn healthy cash into controller allocation.
        if(afterState.debt==modeled){_root().emergencySyncNative(id,false);return bytes32(0);}
        (bool staticOwners,uint256 provedStart)=_root().staticNativeOwners(id,beforeState.debt);
        if(!staticOwners)require(cash<=_policy().emergencyCashLimit(),SourceReviewUnavailable());
        uint256 earliest=Math.max(p.entryIndex,Math.mulDiv(beforeState.debt,1e27,p.weight,Math.Rounding.Ceil));
        require(index>earliest,SourceReviewUnavailable());
        _root().emergencyFreeze();NativeIncomeModule.retireVerifiedLoss(nativeData,id,index,beforeState.debt);
        if(index>_income().lastEpochEnd())_income().moduleCloseEpoch();
        bytes32 identity=keccak256(abi.encode(block.chainid,m.collection,m.tokenId,beforeState.debt,afterState.debt));
        receipt=keccak256(abi.encode(address(this),"canonical-native-anomaly",identity));
        _income().moduleRecordCash(receipt,cash);
        s.reviews[inventory]=Review(inventory,id,p.weight,beforeState.debt,afterState.debt,earliest,index,_income().totalSupply(),_root().lossEpoch(),receipt,true,staticOwners);
        s.activeInventory=inventory;s.receiptInventory[receipt]=inventory;m.quarantined=true;
        if(staticOwners){
            uint256 epoch=_income().epochCount();(uint256 start,uint256 end,uint256 weight,,)=_income().epochs(epoch);
            require(start==provedStart&&end==index&&weight==s.reviews[inventory].supply*(end-start),SourceReviewUnavailable());
            uint256[] memory ids=new uint256[](1);ids[0]=epoch;uint256[] memory amounts=new uint256[](1);amounts[0]=cash;_income().moduleAllocate(receipt,ids,amounts);
        }else _policy().register(receipt,address(BscHashrateSource(_native().inspector()).MINING()),identity,keccak256(abi.encode(address(this),inventory,id,m.collection,m.tokenId,p.weight)),earliest,index,keccak256(abi.encode(identity,index,modeled,cash)));
        emit NativeSourceReview(inventory,receipt,beforeState.debt,afterState.debt,earliest,index);
    }
    function restore(Store storage s,PoolCustodyModule.Store storage custody,uint256 inventory) public returns(uint256 followUpCash) {
        Review storage r=s.reviews[inventory];PoolCustodyModule.Miner storage m=custody.miners[inventory];
        require(r.open&&s.activeInventory==inventory&&m.active&&m.quarantined&&!m.writtenOff&&custody.nativePosition[inventory]==r.position,SourceReviewUnavailable());
        require((r.primaryResolved||_policy().unresolvedIncome(r.receipt).resolved)&&_income().totalSupply()==r.supply&&_root().lossEpoch()==r.lossEpoch,SourceReviewUnavailable());
        uint256 index=_income().moduleCheckpoint();require(index>r.latest,SourceModelUnrecovered());
        ProductionNativeIncome.NativeState memory beforeState=IPoolCustodyBridge(address(this)).custodyReadNative(m.collection,m.tokenId);
        uint256 accrued=Math.mulDiv(r.weight,index,1e27);
        require(beforeState.owner==address(this)&&beforeState.eligible&&beforeState.weight==r.weight&&beforeState.debt>=r.afterDebt&&beforeState.debt<=accrued&&beforeState.pending==accrued-beforeState.debt,SourceModelUnrecovered());
        IERC20 token=IERC20(_income().rewardToken());uint256 beforeCash=token.balanceOf(address(this));
        if(beforeState.pending>0)IProductionNativeBridge(address(this)).moduleCollectNative(m.collection,m.tokenId);
        require(_income().moduleCheckpoint()==index,SourceClaimNotExact());ProductionNativeIncome.NativeState memory afterState=IPoolCustodyBridge(address(this)).custodyReadNative(m.collection,m.tokenId);
        require(afterState.owner==address(this)&&afterState.eligible&&afterState.weight==r.weight&&afterState.pending==0&&afterState.debt==accrued&&token.balanceOf(address(this))-beforeCash==afterState.debt-beforeState.debt,SourceClaimNotExact());
        followUpCash=accrued-r.afterDebt;
        if(index>_income().lastEpochEnd())_income().moduleCloseEpoch();
        if(followUpCash>0){
            uint256 epoch=_income().epochCount();(uint256 start,uint256 end,uint256 weight,,)=_income().epochs(epoch);
            // Every H balance was frozen from the capture boundary; no loss is permitted
            // while this review is open. Thus actual follow-up cash has a chain-proved owner
            // distribution even if the earlier anomalous receipt required emergency approval.
            require(start>=r.latest&&end==index&&weight==r.supply*(end-start),SourceModelUnrecovered());
            bytes32 receipt=keccak256(abi.encode(address(this),"canonical-post-review",r.receipt,r.afterDebt,accrued));
            _income().moduleRecordCash(receipt,followUpCash);uint256[] memory ids=new uint256[](1);ids[0]=epoch;uint256[] memory amounts=new uint256[](1);amounts[0]=followUpCash;_income().moduleAllocate(receipt,ids,amounts);
        }
        (uint256 newPosition,uint256 power)=IPoolCustodyBridge(address(this)).custodyTrackNative(m.collection,m.tokenId);require(power==m.power,SourceModelUnrecovered());
        custody.nativePosition[inventory]=newPosition;m.quarantined=false;r.open=false;s.activeInventory=0;
        emit NativeSourceReviewClosed(inventory,newPosition,followUpCash);
    }
}
