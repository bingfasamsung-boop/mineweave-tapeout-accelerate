// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionNativeIncome.sol";
import "hashpool-next/ProductionLegacyIncome.sol";
interface IIncomeLensPool is IProductionIncomeCore {
    function nativePositions(uint256 id) external view returns(ProductionNativeIncome.NativePosition memory);
    function legacyWindow(uint256 id,uint256 window) external view returns(ProductionLegacyIncome.LegacyCashWindow memory);
}
/// @notice Read-only derived arithmetic kept outside the asset root for EIP-170 headroom.
/// Mirrors the fixed native/legacy funding libraries; no authority, custody or configuration.
contract ProductionIncomeLens {
    function nativeEpochBudget(address pool,uint256 id,uint256 epoch) external view returns(uint256) {
        IIncomeLensPool root=IIncomeLensPool(pool);ProductionNativeIncome.NativePosition memory p=root.nativePositions(id);
        require(p.weight>0&&epoch>0&&epoch<=root.epochCount(),"NATIVE_UNKNOWN_INTERVAL");
        (uint256 epochStart,uint256 end,,,)=root.epochs(epoch);uint256 start=Math.max(p.entryIndex,epochStart);
        if(!p.active)end=Math.min(end,p.exitIndex);
        return end>start?Math.mulDiv(p.weight,end,1e27)-Math.mulDiv(p.weight,start,1e27):0;
    }
    function legacyWindowBudget(address pool,uint256 id,uint256 window,uint256 epoch) external view returns(uint256) {
        IIncomeLensPool root=IIncomeLensPool(pool);require(epoch>0&&epoch<=root.epochCount(),"LEGACY_UNKNOWN_EPOCH");
        ProductionLegacyIncome.LegacyCashWindow memory w=root.legacyWindow(id,window);(uint256 epochStart,uint256 epochEnd,,,)=root.epochs(epoch);
        uint256 start=Math.max(epochStart,w.start);uint256 end=Math.min(epochEnd,w.end);if(end<=start)return 0;
        return Math.mulDiv(w.entitlement,end-w.start,w.end-w.start)-Math.mulDiv(w.entitlement,start-w.start,w.end-w.start);
    }
}
