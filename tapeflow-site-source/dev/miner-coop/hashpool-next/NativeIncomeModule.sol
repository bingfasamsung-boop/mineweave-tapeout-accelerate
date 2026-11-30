// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionNativeIncome.sol";
import "hashpool-next/ProductionIncomeCore.sol";
/// @notice Fixed linked implementation. No administrator, custody transfer or upgrade setter.
library NativeIncomeModule {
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
    uint256 private constant SOURCE_ACC = 1e27;
    struct Store {
        uint256 next;
        mapping(uint256 => ProductionNativeIncome.NativePosition) positions;
        mapping(bytes32 => uint256) active;
        mapping(uint256 => bytes32[]) receiptIds;
    }
    event NativeTracked(uint256 indexed position, address collection, uint256 tokenId, uint256 weight, uint256 entryIndex, uint256 initialDebt);
    event NativeCashRecognized(uint256 indexed position, bytes32 indexed receipt, uint256 debtFrom, uint256 debtTo, uint256 amount);
    event NativeEnded(uint256 indexed position, uint256 exitIndex);
    event NativeLossRetired(uint256 indexed position, uint256 paidThroughIndex, uint256 recognizedDebt);
    function _core() private view returns (IProductionIncomeCore) { return IProductionIncomeCore(address(this)); }
    function _exists(bytes32 receipt) private view returns (bool found) { (,,found) = _core().receipts(receipt); }
    function _unallocated(bytes32 receipt) private view returns (uint256 amount) { (,amount,) = _core().receipts(receipt); }
    function _freshNativeIndex() private returns (uint256 index) {
        index = _core().moduleCheckpoint();
        require(index >= _core().lastObservedIndex() && index <= 1e44, NATIVE_INDEX_RANGE());
    }
    function _paidAt(uint256 weight, uint256 index) private pure returns (uint256) { return Math.mulDiv(weight, index, SOURCE_ACC); }
    function _verifiedNative(ProductionNativeIncome.NativePosition storage p, uint256 index) private view returns (ProductionNativeIncome.NativeState memory state) {
        state = IProductionNativeBridge(address(this)).moduleReadNative(p.collection, p.tokenId);
        require(state.owner == address(this) && state.eligible && state.weight == p.weight, NATIVE_CUSTODY_OR_POWER());
        // Check the model at EVERY recognition, not only against past sample predictions.
        // Unknown source behavior or weight changes freeze this path; never guess zero income.
        require(state.debt <= _paidAt(state.weight, index) && state.pending == _paidAt(state.weight, index) - state.debt, NATIVE_SOURCE_ACCOUNTING());
        require(state.debt >= p.recognizedDebt, NATIVE_DEBT_REGRESSION());
    }
    function _trackNative(Store storage data, address collection, uint256 tokenId) public returns (uint256 id) {
        bytes32 key = keccak256(abi.encode(collection, tokenId));
        require(data.active[key] == 0, NATIVE_ALREADY_ACTIVE());
        uint256 index = _freshNativeIndex(); ProductionNativeIncome.NativeState memory state = IProductionNativeBridge(address(this)).moduleReadNative(collection, tokenId);
        require(state.owner == address(this) && state.eligible && state.weight > 0 && state.weight <= type(uint128).max, NATIVE_NOT_DEPOSITED());
        require(state.pending == 0 && state.debt == _paidAt(state.weight, index), PRE_ENTRY_NOT_SETTLED());
        id = ++data.next;
        data.positions[id] = ProductionNativeIncome.NativePosition(collection, tokenId, state.weight, index, 0, state.debt, _core().epochCount() + 1, 0, 0, true);
        data.active[key] = id;
        emit NativeTracked(id, collection, tokenId, state.weight, index, state.debt);
    }
    function _recognizeNative(Store storage data, uint256 id, uint256 index) private returns (uint256 amount) {
        ProductionNativeIncome.NativePosition storage p = data.positions[id]; require(p.active, NATIVE_NOT_ACTIVE());
        ProductionNativeIncome.NativeState memory state = _verifiedNative(p, index);
        amount = state.debt - p.recognizedDebt; if (amount == 0) return 0;
        require(IERC20(_core().rewardToken()).balanceOf(address(this)) >= _core().reservedCash() + amount, NATIVE_CASH_NOT_RECEIVED());
        bytes32 receiptId = keccak256(abi.encode(address(this), id, p.recognizedDebt, state.debt));
        require(!_exists(receiptId), NATIVE_RECEIPT_REPLAY());
        _core().moduleRecordCash(receiptId, amount);
        data.receiptIds[id].push(receiptId);
        emit NativeCashRecognized(id, receiptId, p.recognizedDebt, state.debt, amount);
        p.recognizedDebt = state.debt;
    }
    function _syncNative(Store storage data, uint256 id, bool collect) public returns (uint256 amount) {
        ProductionNativeIncome.NativePosition storage p = data.positions[id]; require(p.active, NATIVE_NOT_ACTIVE());
        uint256 index = _freshNativeIndex();
        ProductionNativeIncome.NativeState memory beforeState = _verifiedNative(p, index);
        if (collect && beforeState.pending > 0) {
            uint256 beforeCash = IERC20(_core().rewardToken()).balanceOf(address(this));
            IProductionNativeBridge(address(this)).moduleCollectNative(p.collection, p.tokenId);
            // Claim must leave the same official checkpoint and physical ownership.
            require(_freshNativeIndex() == index, NATIVE_INDEX_CHANGED_DURING_CLAIM());
            ProductionNativeIncome.NativeState memory afterState = _verifiedNative(p, index);
            require(afterState.pending == 0, NATIVE_CLAIM_INCOMPLETE());
            uint256 afterCash = IERC20(_core().rewardToken()).balanceOf(address(this));
            // Old donations or another position's unrecognized cash must not conceal a
            // non-exact DIRECT collection. Historical external claims use debt + funded reserve.
            require(afterCash >= beforeCash && afterCash - beforeCash == afterState.debt - beforeState.debt, NATIVE_CLAIM_CASH_MISMATCH());
        }
        return _recognizeNative(data, id, index);
    }
    function _endNative(Store storage data, uint256 id) public returns (uint256 index) {
        _syncNative(data, id, true); ProductionNativeIncome.NativePosition storage p = data.positions[id]; index = _freshNativeIndex();
        ProductionNativeIncome.NativeState memory state = _verifiedNative(p, index); require(state.pending == 0, NATIVE_EXIT_UNPAID());
        p.exitIndex = index; p.active = false;
        data.active[keccak256(abi.encode(p.collection, p.tokenId))] = 0;
        emit NativeEnded(id, index);
    }
    /// @dev Only the final pool's self-only, canonically proved loss bridge may call this.
    /// A revoked miner cannot use the healthy collector. Do not extrapolate its former weight
    /// to today's index, reset its paid marker, or reuse this lifetime for a later re-entry.
    /// Exact unchanged paid debt is checked by the lifecycle module before this transition.
    function retireVerifiedLoss(Store storage data, uint256 id, uint256 index, uint256 sourceDebt) public {
        ProductionNativeIncome.NativePosition storage p = data.positions[id];
        require(p.active && sourceDebt == p.recognizedDebt, NATIVE_DEBT_REGRESSION());
        // Largest index whose modeled cumulative paid amount is no greater than the last
        // proved paid marker. Cumulative floors preserve every already-recorded BEM atom.
        uint256 paidThrough = Math.mulDiv(sourceDebt + 1, SOURCE_ACC, p.weight, Math.Rounding.Ceil) - 1;
        paidThrough = Math.min(index, paidThrough);
        require(paidThrough >= p.entryIndex && _paidAt(p.weight, paidThrough) == sourceDebt, NATIVE_SOURCE_ACCOUNTING());
        p.exitIndex = paidThrough; p.active = false;
        delete data.active[keccak256(abi.encode(p.collection, p.tokenId))];
        emit NativeLossRetired(id, paidThrough, sourceDebt);
    }
    function nativeEpochBudget(Store storage data, uint256 id, uint256 epochId) public view returns (uint256) {
        ProductionNativeIncome.NativePosition storage p = data.positions[id]; require(p.weight > 0 && epochId > 0 && epochId <= _core().epochCount(), NATIVE_UNKNOWN_INTERVAL());
        (uint256 epochStart, uint256 epochEnd,,,) = _core().epochs(epochId);
        uint256 start = Math.max(p.entryIndex, epochStart); uint256 end = epochEnd;
        if (!p.active) end = Math.min(end, p.exitIndex);
        return end > start ? _paidAt(p.weight, end) - _paidAt(p.weight, start) : 0;
    }
    function _fundNativeEpochs(Store storage data, uint256 id, uint256 maximumSteps) public returns (uint256 funded) {
        require(maximumSteps > 0 && maximumSteps <= 16, NATIVE_BATCH_BOUND());
        ProductionNativeIncome.NativePosition storage p = data.positions[id]; require(p.weight > 0, NATIVE_UNKNOWN_POSITION());
        for (uint256 step; step < maximumSteps && p.nextEpoch <= _core().epochCount(); ++step) {
            uint256 budget = nativeEpochBudget(data, id, p.nextEpoch);
            require(p.epochAllocated <= budget, NATIVE_EPOCH_OVERALLOCATION());
            uint256 remaining = budget - p.epochAllocated;
            if (remaining == 0) { p.nextEpoch++; p.epochAllocated = 0; continue; }
            if (p.receiptCursor == data.receiptIds[id].length) break;
            bytes32 receiptId = data.receiptIds[id][p.receiptCursor];
            uint256 amount = Math.min(remaining, _unallocated(receiptId));
            if (amount == 0) { p.receiptCursor++; continue; }
            uint256[] memory ids = new uint256[](1); ids[0] = p.nextEpoch;
            uint256[] memory amounts = new uint256[](1); amounts[0] = amount;
            _core().moduleAllocate(receiptId, ids, amounts);
            p.epochAllocated += amount; funded += amount;
            if (_unallocated(receiptId) == 0) p.receiptCursor++;
        }
    }
}
