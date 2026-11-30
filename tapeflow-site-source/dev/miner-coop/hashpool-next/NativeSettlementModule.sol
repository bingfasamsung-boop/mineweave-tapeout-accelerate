// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionNativeIncome.sol";
interface ISettlementSerial is IProductionIncomeCore { function checkpointSerial() external view returns(uint256); }
/// @notice Fixed linked primary-proof bookkeeping. Every positive H movement MUST checkpoint
/// the root, so an unchanged serial (apart from the collector's two checkpoints) proves static
/// ownership. Extra unrelated checkpoints conservatively disable the proof; never weaken it.
library NativeSettlementModule {
    struct Settled { uint256 serial; uint256 index; uint256 debt; }
    struct Store { mapping(uint256=>Settled) items; }
    function record(Store storage s,NativeIncomeModule.Store storage nativeData,uint256 id,uint256 index) external {
        ProductionNativeIncome.NativePosition storage p=nativeData.positions[id];ISettlementSerial root=ISettlementSerial(address(this));
        if(p.active&&p.recognizedDebt==Math.mulDiv(p.weight,index,1e27)){
            if(root.totalSupply()>0&&index>root.lastEpochEnd())root.moduleCloseEpoch();
            s.items[id]=Settled(root.checkpointSerial(),index,p.recognizedDebt);
        }
    }
    function staticOwners(Store storage s,uint256 id,uint256 debt,uint256 serial) external view returns(bool proved,uint256 index) {
        Settled storage p=s.items[id];return(p.serial>0&&p.serial+2==serial&&p.debt==debt,p.index);
    }
}
