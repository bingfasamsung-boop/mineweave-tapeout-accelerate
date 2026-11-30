// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionIncomeCore.sol";
import "hashpool-next/LegacyIncomeModule.sol";
interface IProductionLegacyBridge {
    function moduleReadLegacy(address ledger, uint256 series) external view returns (ProductionLegacyIncome.LegacyState memory);
    function moduleCollectLegacy(address ledger, uint256 series) external;
}
abstract contract ProductionLegacyIncome is ProductionIncomeCore {
    error LEGACY_INDEX_RANGE();
    error LEGACY_WINDOW_NOT_CLEARED();
    error LEGACY_CUSTODY_OR_TERMS_CHANGED();
    error LEGACY_COUNTER_REGRESSION();
    error LEGACY_ALLOCATION_REGRESSION();
    error LEGACY_SOURCE_CASH_DEFICIT();
    error LEGACY_UNSUPPORTED_ALLOCATION();
    error LEGACY_ALREADY_ACTIVE();
    error LEGACY_BAD_ENTRY();
    error LEGACY_ZERO_H();
    error LEGACY_NOT_ACTIVE();
    error LEGACY_INDEX_CHANGED_DURING_COLLECTION();
    error LEGACY_DIRECT_PAYMENT_MISMATCH();
    error LEGACY_CASH_NOT_RECEIVED();
    error LEGACY_CASH_WITHOUT_EARNING_INTERVAL();
    error LEGACY_RECEIPT_REPLAY();
    error LEGACY_UNKNOWN_EPOCH();
    error LEGACY_BATCH_BOUND();
    error LEGACY_UNKNOWN_POSITION();
    error LEGACY_EPOCH_GAP();
    error LEGACY_EPOCH_OVERALLOCATION();
    error LEGACY_WINDOW_OVERALLOCATION();
    struct LegacyState {
        bytes32 asset;
        address vault;
        uint256 wholePower;
        uint256 quantity;
        uint256 totalShares;
        uint256 sourcePaid;
        uint256 ledgerGross; // totalDistributed + unallocated + CURRENT vault BEM
        uint256 ledgerAllocated; // old ledger totalDistributed, independent of payment timing
        uint256 ledgerDust;
        uint256 paidToPool; // old ledger cumulative exact successful payments to this pool
        uint256 owedToPool;
        uint256 sourcePending;
        uint256 vaultCash;
        bool eligible;
    }
    struct LegacyPosition {
        address ledger;
        uint256 series;
        bytes32 asset;
        address vault;
        uint256 wholePower;
        uint256 quantity;
        uint256 totalShares;
        uint256 accountedPaid;
        uint256 accountedAllocated;
        uint256 sourcePaid;
        uint256 ledgerGross;
        uint256 ledgerAllocated;
        uint256 windowStart;
        uint256 lastEpoch;
        uint256 windowCursor;
        uint256 receiptCursor;
        bool active;
    }
    struct LegacyCashWindow {
        uint256 start;
        uint256 end;
        uint256 entitlement; // actual old-ledger allocation; NOT necessarily received cash
        uint256 nextEpoch;
        uint256 allocated;
        uint256 epochAllocated;
    }
    LegacyIncomeModule.Store internal legacyStore;
    event LegacyTracked(uint256 indexed id, address indexed ledger, uint256 indexed series, uint256 quantity, uint256 totalShares, uint256 power, uint256 index);
    event LegacyWindowCaptured(uint256 indexed id, bytes32 indexed receipt, uint256 start, uint256 end, uint256 actualCash, uint256 sourcePaidDelta);
    event LegacyEntitlementRecorded(uint256 indexed id, uint256 indexed window, uint256 start, uint256 end, uint256 actualOldLedgerAllocation);
    event LegacyExtraLedgerCashObserved(uint256 indexed id, uint256 wholeSeriesExcess, uint256 start, uint256 end);
    event LegacyEnded(uint256 indexed id, uint256 index);
    function _readLegacy(address ledger, uint256 series) internal view virtual returns (LegacyState memory);
    function _collectLegacy(address ledger, uint256 series) internal virtual;
    function moduleReadLegacy(address ledger, uint256 series) external view onlyIncomeSelf returns (LegacyState memory) { return _readLegacy(ledger, series); }
    function moduleCollectLegacy(address ledger, uint256 series) external onlyIncomeSelf { _collectLegacy(ledger, series); }
    function _legacyPosition(uint256 id) internal view returns (LegacyPosition storage) { return legacyStore.positions[id]; }
    function _activeLegacyPosition(bytes32 key) internal view returns (uint256) { return legacyStore.active[key]; }
    function nextLegacyPosition() external view returns (uint256) { return legacyStore.next + 1; }
    function legacyPositions(uint256 id) external view returns (LegacyPosition memory) { return legacyStore.positions[id]; }
    function legacyWindowCount(uint256 id) external view returns (uint256) { return legacyStore.windows[id].length; }
    function legacyWindow(uint256 id, uint256 i) external view returns (LegacyCashWindow memory) { return legacyStore.windows[id][i]; }
    function legacyReceiptCount(uint256 id) external view returns (uint256) { return legacyStore.receiptIds[id].length; }
    function _prepareLegacySupplyChange() private {
        if (totalSupply() > 0) {
            uint256 index = _checkpointYieldIndex();
            require(index >= lastObservedIndex && index <= MAX_YIELD_INDEX, LEGACY_INDEX_RANGE());
            if (index > lastEpochEnd) _closeRewardEpoch();
        }
    }
    function _mintWithLegacyBoundary(address user, uint256 amount) internal { _prepareLegacySupplyChange(); _mint(user, amount); }
    function _burnWithLegacyBoundary(address user, uint256 amount) internal { _prepareLegacySupplyChange(); _burn(user, amount); }
    function _trackLegacy(address ledger, uint256 series) internal returns (uint256, uint256) { return LegacyIncomeModule._trackLegacy(legacyStore, ledger, series); }
    function _syncLegacy(uint256 id, bool collect) internal returns (uint256) { return LegacyIncomeModule._syncLegacy(legacyStore, id, collect); }
    function _endLegacy(uint256 id) internal { LegacyIncomeModule._endLegacy(legacyStore, id); }
    function _retireLegacyVerifiedLoss(uint256 id,uint256 index,LegacyState memory state) internal { LegacyIncomeModule.retireVerifiedLoss(legacyStore,id,index,state); }
    function _recoverRetiredLegacyCash(uint256 id,LegacyState memory state) internal returns(uint256) { return LegacyIncomeModule.recoverRetiredCash(legacyStore,id,state); }
    function _fundLegacyEpochs(uint256 id, uint256 steps) internal returns (uint256) { return LegacyIncomeModule._fundLegacyEpochs(legacyStore, id, steps); }
}
