// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionIncomeCore.sol";
import "hashpool-next/NativeIncomeModule.sol";
interface IProductionNativeBridge {
    function moduleReadNative(address collection, uint256 tokenId) external view returns (ProductionNativeIncome.NativeState memory);
    function moduleCollectNative(address collection, uint256 tokenId) external;
}
abstract contract ProductionNativeIncome is ProductionIncomeCore {
    error NATIVE_INDEX_RANGE();
    error NATIVE_CUSTODY_OR_POWER();
    error NATIVE_SOURCE_ACCOUNTING();
    error NATIVE_DEBT_REGRESSION();
    error NATIVE_ALREADY_ACTIVE();
    error NATIVE_NOT_DEPOSITED();
    error PRE_ENTRY_NOT_SETTLED();
    error NATIVE_NOT_ACTIVE();
    error NATIVE_CASH_NOT_RECEIVED();
    error NATIVE_RECEIPT_REPLAY();
    error NATIVE_INDEX_CHANGED_DURING_CLAIM();
    error NATIVE_CLAIM_INCOMPLETE();
    error NATIVE_CLAIM_CASH_MISMATCH();
    error NATIVE_EXIT_UNPAID();
    error NATIVE_UNKNOWN_INTERVAL();
    error NATIVE_BATCH_BOUND();
    error NATIVE_UNKNOWN_POSITION();
    error NATIVE_EPOCH_OVERALLOCATION();
    uint256 internal constant SOURCE_ACC = 1e27;
    struct NativeState { uint256 weight; uint256 debt; uint256 pending; address owner; bool eligible; }
    struct NativePosition {
        address collection;
        uint256 tokenId;
        uint256 weight;
        uint256 entryIndex;
        uint256 exitIndex;
        uint256 recognizedDebt;
        uint256 nextEpoch;
        uint256 epochAllocated;
        uint256 receiptCursor;
        bool active;
    }
    NativeIncomeModule.Store internal nativeStore;
    event NativeTracked(uint256 indexed position, address collection, uint256 tokenId, uint256 weight, uint256 entryIndex, uint256 initialDebt);
    event NativeCashRecognized(uint256 indexed position, bytes32 indexed receipt, uint256 debtFrom, uint256 debtTo, uint256 amount);
    event NativeEnded(uint256 indexed position, uint256 exitIndex);
    constructor(address bem_, string memory name_, string memory symbol_) FundedHRewards(bem_, name_, symbol_) {}
    function _readNative(address collection, uint256 tokenId) internal view virtual returns (NativeState memory);
    function _collectNative(address collection, uint256 tokenId) internal virtual;
    function moduleReadNative(address collection, uint256 tokenId) external view onlyIncomeSelf returns (NativeState memory) { return _readNative(collection, tokenId); }
    function moduleCollectNative(address collection, uint256 tokenId) external onlyIncomeSelf { _collectNative(collection, tokenId); }
    function _nativePosition(uint256 id) internal view returns (NativePosition storage) { return nativeStore.positions[id]; }
    function nextNativePosition() external view returns (uint256) { return nativeStore.next + 1; }
    function nativePositions(uint256 id) public view returns (NativePosition memory) { return nativeStore.positions[id]; }
    function nativeReceiptCount(uint256 id) external view returns (uint256) { return nativeStore.receiptIds[id].length; }
    function _trackNative(address collection, uint256 tokenId) internal returns (uint256) { return NativeIncomeModule._trackNative(nativeStore, collection, tokenId); }
    function _syncNative(uint256 id, bool collect) internal virtual returns (uint256) { return NativeIncomeModule._syncNative(nativeStore, id, collect); }
    function _endNative(uint256 id) internal returns (uint256) { return NativeIncomeModule._endNative(nativeStore, id); }
    function _retireNativeVerifiedLoss(uint256 id, uint256 index, uint256 sourceDebt) internal { NativeIncomeModule.retireVerifiedLoss(nativeStore, id, index, sourceDebt); }
    function _fundNativeEpochs(uint256 id, uint256 steps) internal returns (uint256) { return NativeIncomeModule._fundNativeEpochs(nativeStore, id, steps); }
}
