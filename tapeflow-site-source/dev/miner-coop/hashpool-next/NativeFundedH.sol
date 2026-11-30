// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/FundedHRewards.sol";

/// @notice Candidate NATIVE income integration. Still abstract: no public custody, mint or governance.
/// Legacy fractional receipts and production loss/redemption integration are deliberately NOT implied.
abstract contract NativeFundedH is FundedHRewards {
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
    uint256 public nextNativePosition = 1;
    mapping(uint256 => NativePosition) public nativePositions;
    mapping(bytes32 => uint256) public activeNativePosition;
    mapping(uint256 => bytes32[]) private nativeReceiptIds;
    event NativeTracked(uint256 indexed position, address collection, uint256 tokenId, uint256 weight, uint256 entryIndex, uint256 initialDebt);
    event NativeCashRecognized(uint256 indexed position, bytes32 indexed receipt, uint256 debtFrom, uint256 debtTo, uint256 amount);
    event NativeEnded(uint256 indexed position, uint256 exitIndex);

    constructor(address bem_, string memory name_, string memory symbol_) FundedHRewards(bem_, name_, symbol_) {}
    function _readNative(address collection, uint256 tokenId) internal view virtual returns (NativeState memory);
    function _collectNative(address collection, uint256 tokenId) internal virtual;

    function _freshNativeIndex() private returns (uint256 index) {
        index = _checkpointYieldIndex();
        require(index >= lastObservedIndex && index <= MAX_YIELD_INDEX, NATIVE_INDEX_RANGE());
    }
    function _paidAt(uint256 weight, uint256 index) private pure returns (uint256) { return Math.mulDiv(weight, index, SOURCE_ACC); }
    function _verifiedNative(NativePosition storage p, uint256 index) private view returns (NativeState memory state) {
        state = _readNative(p.collection, p.tokenId);
        require(state.owner == address(this) && state.eligible && state.weight == p.weight, NATIVE_CUSTODY_OR_POWER());
        // Check the model at EVERY recognition, not only against past sample predictions.
        // Unknown source behavior or weight changes freeze this path; never guess zero income.
        require(state.debt <= _paidAt(state.weight, index) && state.pending == _paidAt(state.weight, index) - state.debt, NATIVE_SOURCE_ACCOUNTING());
        require(state.debt >= p.recognizedDebt, NATIVE_DEBT_REGRESSION());
    }
    /// @dev Parent must settle pre-entry income to its OLD owner BEFORE transfer, then register/mint
    /// atomically. No caller-entered weight, debt, period or income amount is accepted.
    function _trackNative(address collection, uint256 tokenId) internal returns (uint256 id) {
        bytes32 key = keccak256(abi.encode(collection, tokenId));
        require(activeNativePosition[key] == 0, NATIVE_ALREADY_ACTIVE());
        uint256 index = _freshNativeIndex(); NativeState memory state = _readNative(collection, tokenId);
        require(state.owner == address(this) && state.eligible && state.weight > 0 && state.weight <= type(uint128).max, NATIVE_NOT_DEPOSITED());
        require(state.pending == 0 && state.debt == _paidAt(state.weight, index), PRE_ENTRY_NOT_SETTLED());
        id = nextNativePosition++;
        nativePositions[id] = NativePosition(collection, tokenId, state.weight, index, 0, state.debt, epochCount + 1, 0, 0, true);
        activeNativePosition[key] = id;
        emit NativeTracked(id, collection, tokenId, state.weight, index, state.debt);
    }
    function nativeReceiptCount(uint256 id) external view returns (uint256) { return nativeReceiptIds[id].length; }
    function nativeReceipt(uint256 id, uint256 index) external view returns (bytes32) { return nativeReceiptIds[id][index]; }

    /// @dev Handles already-arrived third-party claims as well as parent-triggered collections.
    /// Debt advance identifies source cash; actual UNRESERVED balance funds it. Donations alone
    /// never create a debt marker or income receipt. Cash is fungible but cannot be reserved twice.
    function _recognizeNative(uint256 id, uint256 index) private returns (uint256 amount) {
        NativePosition storage p = nativePositions[id]; require(p.active, NATIVE_NOT_ACTIVE());
        NativeState memory state = _verifiedNative(p, index);
        amount = state.debt - p.recognizedDebt; if (amount == 0) return 0;
        require(rewardToken.balanceOf(address(this)) >= reservedCash + amount, NATIVE_CASH_NOT_RECEIVED());
        bytes32 receiptId = keccak256(abi.encode(address(this), id, p.recognizedDebt, state.debt));
        require(!receipts[receiptId].exists, NATIVE_RECEIPT_REPLAY());
        receipts[receiptId] = Receipt(amount, amount, true); reservedCash += amount; totalReceived += amount;
        nativeReceiptIds[id].push(receiptId);
        emit CashCaptured(receiptId, amount);
        emit NativeCashRecognized(id, receiptId, p.recognizedDebt, state.debt, amount);
        p.recognizedDebt = state.debt;
    }
    function _syncNative(uint256 id, bool collect) internal returns (uint256 amount) {
        NativePosition storage p = nativePositions[id]; require(p.active, NATIVE_NOT_ACTIVE());
        uint256 index = _freshNativeIndex();
        NativeState memory beforeState = _verifiedNative(p, index);
        if (collect && beforeState.pending > 0) {
            uint256 beforeCash = rewardToken.balanceOf(address(this));
            _collectNative(p.collection, p.tokenId);
            // Claim must leave the same official checkpoint and physical ownership.
            require(_freshNativeIndex() == index, NATIVE_INDEX_CHANGED_DURING_CLAIM());
            NativeState memory afterState = _verifiedNative(p, index);
            require(afterState.pending == 0, NATIVE_CLAIM_INCOMPLETE());
            uint256 afterCash = rewardToken.balanceOf(address(this));
            // Old donations or another position's unrecognized cash must not conceal a
            // non-exact DIRECT collection. Historical external claims use debt + funded reserve.
            require(afterCash >= beforeCash && afterCash - beforeCash == afterState.debt - beforeState.debt, NATIVE_CLAIM_CASH_MISMATCH());
        }
        return _recognizeNative(id, index);
    }
    /// @dev Close BEFORE physical NFT delivery. Any unreadable/unpaid current income blocks normal
    /// exit; a future reviewed dual-controller emergency path must have explicit economic handling.
    function _endNative(uint256 id) internal returns (uint256 index) {
        _syncNative(id, true); NativePosition storage p = nativePositions[id]; index = _freshNativeIndex();
        NativeState memory state = _verifiedNative(p, index); require(state.pending == 0, NATIVE_EXIT_UNPAID());
        p.exitIndex = index; p.active = false;
        activeNativePosition[keccak256(abi.encode(p.collection, p.tokenId))] = 0;
        emit NativeEnded(id, index);
    }

    function nativeEpochBudget(uint256 id, uint256 epochId) public view returns (uint256) {
        NativePosition storage p = nativePositions[id]; require(p.weight > 0 && epochId > 0 && epochId <= epochCount, NATIVE_UNKNOWN_INTERVAL());
        Epoch storage epoch = epochs[epochId];
        uint256 start = Math.max(p.entryIndex, epoch.start); uint256 end = epoch.end;
        if (!p.active) end = Math.min(end, p.exitIndex);
        return end > start ? _paidAt(p.weight, end) - _paidAt(p.weight, start) : 0;
    }
    /// @dev Deterministic FIFO into CLOSED earning intervals. Caller chooses only work bound,
    /// never amounts/epochs. Receipt and epoch cursors make delayed batches replay-safe and O(bound).
    function _fundNativeEpochs(uint256 id, uint256 maximumSteps) internal returns (uint256 funded) {
        require(maximumSteps > 0 && maximumSteps <= MAX_RECEIPT_ALLOCATIONS, NATIVE_BATCH_BOUND());
        NativePosition storage p = nativePositions[id]; require(p.weight > 0, NATIVE_UNKNOWN_POSITION());
        for (uint256 step; step < maximumSteps && p.nextEpoch <= epochCount; ++step) {
            uint256 budget = nativeEpochBudget(id, p.nextEpoch);
            require(p.epochAllocated <= budget, NATIVE_EPOCH_OVERALLOCATION());
            uint256 remaining = budget - p.epochAllocated;
            if (remaining == 0) { p.nextEpoch++; p.epochAllocated = 0; continue; }
            if (p.receiptCursor == nativeReceiptIds[id].length) break;
            bytes32 receiptId = nativeReceiptIds[id][p.receiptCursor];
            uint256 amount = Math.min(remaining, receipts[receiptId].unallocated);
            if (amount == 0) { p.receiptCursor++; continue; }
            uint256[] memory ids = new uint256[](1); ids[0] = p.nextEpoch;
            uint256[] memory amounts = new uint256[](1); amounts[0] = amount;
            _allocateRewardCash(receiptId, ids, amounts);
            p.epochAllocated += amount; funded += amount;
            if (receipts[receiptId].unallocated == 0) p.receiptCursor++;
        }
    }
}
