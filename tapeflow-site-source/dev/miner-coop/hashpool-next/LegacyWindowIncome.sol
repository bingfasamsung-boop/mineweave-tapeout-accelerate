// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/FundedHRewards.sol";

/// @notice Actual legacy paid-cash windows. Not the native weight * index income formula.
/// Parent must pin the old ledger/source, prove custody and settle pre-entry income.
/// Ordinary H transfers never inspect or collect a legacy series.
abstract contract LegacyWindowIncome is FundedHRewards {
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
    uint256 public nextLegacyPosition = 1;
    mapping(uint256 => LegacyPosition) public legacyPositions;
    mapping(bytes32 => uint256) public activeLegacyPosition;
    mapping(uint256 => LegacyCashWindow[]) private legacyWindows;
    mapping(uint256 => bytes32[]) private legacyReceiptIds;
    event LegacyTracked(uint256 indexed id, address indexed ledger, uint256 indexed series, uint256 quantity, uint256 totalShares, uint256 power, uint256 index);
    event LegacyWindowCaptured(uint256 indexed id, bytes32 indexed receipt, uint256 start, uint256 end, uint256 actualCash, uint256 sourcePaidDelta);
    event LegacyEntitlementRecorded(uint256 indexed id, uint256 indexed window, uint256 start, uint256 end, uint256 actualOldLedgerAllocation);
    // Whole old series incoming excess, NOT an inferred donation amount attributable to H holders.
    event LegacyExtraLedgerCashObserved(uint256 indexed id, uint256 wholeSeriesExcess, uint256 start, uint256 end);
    event LegacyEnded(uint256 indexed id, uint256 index);

    function _readLegacy(address ledger, uint256 series) internal view virtual returns (LegacyState memory);
    function _collectLegacy(address ledger, uint256 series) internal virtual;

    // Supply changes split the global epoch. With constant supply within each epoch,
    // an index-proportional source cash window can use the existing frozen holder integrals.
    // Transfers do NOT close epochs and do NOT call any source asset or collector.
    // The old accounting core deliberately has no overridable _update. Production parents
    // must use these supply wrappers for ALL native/legacy deposit, redemption and loss paths.
    function _prepareLegacySupplyChange() private {
        if (totalSupply() > 0) {
            uint256 index = _checkpointYieldIndex();
            require(index >= lastObservedIndex && index <= MAX_YIELD_INDEX, LEGACY_INDEX_RANGE());
            if (index > lastEpochEnd) _closeRewardEpoch();
        }
    }
    function _mintWithLegacyBoundary(address user, uint256 amount) internal { _prepareLegacySupplyChange(); _mint(user, amount); }
    function _burnWithLegacyBoundary(address user, uint256 amount) internal { _prepareLegacySupplyChange(); _burn(user, amount); }
    function _freshLegacyIndex() private returns (uint256 index) {
        index = _checkpointYieldIndex();
        require(index >= lastObservedIndex && index <= MAX_YIELD_INDEX, LEGACY_INDEX_RANGE());
    }
    function _clear(LegacyState memory s) private pure {
        _sourceClear(s); require(s.owedToPool == 0, LEGACY_WINDOW_NOT_CLEARED());
    }
    function _sourceClear(LegacyState memory s) private pure {
        // Preserve the old ledger's indivisible dust convention: less than one BEM atom
        // attributable to these units cannot be claimed now. Do not permanently block a
        // deposit/exit over that unclaimable fraction, or invent a funded old H debt for it.
        require(s.quantity > 0 && s.totalShares > 0 && Math.mulDiv(s.sourcePending + s.vaultCash + s.ledgerDust, s.quantity, s.totalShares) == 0, LEGACY_WINDOW_NOT_CLEARED());
    }
    function _verifiedLegacy(LegacyPosition storage p) private view returns (LegacyState memory s) {
        s = _readLegacy(p.ledger, p.series);
        require(s.eligible && s.asset == p.asset && s.vault == p.vault && s.wholePower == p.wholePower && s.quantity == p.quantity && s.totalShares == p.totalShares, LEGACY_CUSTODY_OR_TERMS_CHANGED());
        require(s.sourcePaid >= p.sourcePaid && s.ledgerGross >= p.ledgerGross && s.ledgerAllocated >= p.ledgerAllocated && s.paidToPool >= p.accountedPaid, LEGACY_COUNTER_REGRESSION());
        require(s.paidToPool + s.owedToPool >= p.accountedAllocated, LEGACY_ALLOCATION_REGRESSION());
        // User-approved basis is ACTUAL OLD-LEDGER ALLOCATION, not ideal mining power/index.
        // A gift to an old vault may be paid by that ledger under its unchanged rules.
        // Such real credits are allowed and tagged separately; they must NOT freeze exits
        // or be advertised as mined output. Global allocation bounds prevent invented credits.
        require(s.ledgerGross - p.ledgerGross >= s.sourcePaid - p.sourcePaid, LEGACY_SOURCE_CASH_DEFICIT());
        require(s.paidToPool + s.owedToPool - p.accountedAllocated <= s.ledgerAllocated - p.ledgerAllocated, LEGACY_UNSUPPORTED_ALLOCATION());
    }
    /// @dev Parent verifies old owner payment, closes old position BEFORE a quantity change,
    /// receives exact ERC1155 units and then calls this hook, followed atomically by H minting.
    function _trackLegacy(address ledger, uint256 series) internal returns (uint256 id, uint256 hPower) {
        bytes32 key = keccak256(abi.encode(ledger, series)); require(activeLegacyPosition[key] == 0, LEGACY_ALREADY_ACTIVE());
        uint256 index = _freshLegacyIndex(); LegacyState memory s = _readLegacy(ledger, series);
        require(ledger.code.length > 0 && s.eligible && s.asset != bytes32(0) && s.vault != address(0) && s.wholePower > 0 && s.wholePower <= type(uint128).max && s.quantity > 0 && s.quantity <= s.totalShares && s.totalShares <= 20, LEGACY_BAD_ENTRY());
        _clear(s);
        // Align start with a supply boundary even if this is the first legacy entry.
        if (totalSupply() > 0 && index > lastEpochEnd) _closeRewardEpoch();
        hPower = Math.mulDiv(s.wholePower * 1e18, s.quantity, s.totalShares);
        require(hPower > 0, LEGACY_ZERO_H()); id = nextLegacyPosition++;
        LegacyPosition storage p = legacyPositions[id];
        p.ledger = ledger; p.series = series; p.asset = s.asset; p.vault = s.vault;
        p.wholePower = s.wholePower; p.quantity = s.quantity; p.totalShares = s.totalShares;
        p.accountedPaid = s.paidToPool; p.accountedAllocated = s.paidToPool; p.sourcePaid = s.sourcePaid; p.ledgerGross = s.ledgerGross; p.ledgerAllocated = s.ledgerAllocated;
        p.windowStart = index; p.lastEpoch = epochCount; p.active = true;
        activeLegacyPosition[key] = id;
        emit LegacyTracked(id, ledger, series, s.quantity, s.totalShares, hPower, index);
    }
    function legacyWindowCount(uint256 id) external view returns (uint256) { return legacyWindows[id].length; }
    function legacyWindow(uint256 id, uint256 i) external view returns (LegacyCashWindow memory) { return legacyWindows[id][i]; }
    function legacyReceiptCount(uint256 id) external view returns (uint256) { return legacyReceiptIds[id].length; }

    function _syncLegacy(uint256 id, bool collect) internal returns (uint256 cash) {
        LegacyPosition storage p = legacyPositions[id]; require(p.active, LEGACY_NOT_ACTIVE());
        uint256 index = _freshLegacyIndex(); LegacyState memory s = _verifiedLegacy(p);
        if (collect) {
            uint256 beforeCash = rewardToken.balanceOf(address(this)); uint256 beforePaid = s.paidToPool;
            _collectLegacy(p.ledger, p.series);
            require(_freshLegacyIndex() == index, LEGACY_INDEX_CHANGED_DURING_COLLECTION());
            s = _verifiedLegacy(p); uint256 afterCash = rewardToken.balanceOf(address(this));
            require(afterCash >= beforeCash && afterCash - beforeCash == s.paidToPool - beforePaid, LEGACY_DIRECT_PAYMENT_MISMATCH());
        }
        _sourceClear(s);
        // A confirmed allocation in the actual old ledger is NOT a hypothetical estimate.
        // Record its historical window even if payment failed, but reserve/fund ONLY real cash.
        // Later old-debt payment therefore funds that earlier window, not current H owners.
        uint256 entitlement = s.paidToPool + s.owedToPool - p.accountedAllocated;
        cash = s.paidToPool - p.accountedPaid;
        require(rewardToken.balanceOf(address(this)) >= reservedCash + cash, LEGACY_CASH_NOT_RECEIVED());
        if (index > lastEpochEnd) _closeRewardEpoch();
        uint256 extra = (s.ledgerGross - p.ledgerGross) - (s.sourcePaid - p.sourcePaid);
        if (extra > 0) emit LegacyExtraLedgerCashObserved(id, extra, p.windowStart, index);
        if (entitlement > 0) {
            require(index > p.windowStart, LEGACY_CASH_WITHOUT_EARNING_INTERVAL());
            uint256 windowId = legacyWindows[id].length;
            legacyWindows[id].push(LegacyCashWindow(p.windowStart, index, entitlement, p.lastEpoch + 1, 0, 0));
            emit LegacyEntitlementRecorded(id, windowId, p.windowStart, index, entitlement);
        }
        if (cash > 0) {
            bytes32 receipt = keccak256(abi.encode(address(this), id, p.accountedPaid, s.paidToPool, p.windowStart, index));
            require(!receipts[receipt].exists, LEGACY_RECEIPT_REPLAY());
            receipts[receipt] = Receipt(cash, cash, true); reservedCash += cash; totalReceived += cash;
            legacyReceiptIds[id].push(receipt);
            emit CashCaptured(receipt, cash);
            emit LegacyWindowCaptured(id, receipt, p.windowStart, index, cash, s.sourcePaid - p.sourcePaid);
        }
        // A zero-atom old-ledger allocation creates NO hypothetical debt or budget. Old ledger
        // indivisible unallocated dust stays in that ledger and follows its existing rules.
        p.accountedPaid = s.paidToPool; p.accountedAllocated = s.paidToPool + s.owedToPool; p.sourcePaid = s.sourcePaid; p.ledgerGross = s.ledgerGross; p.ledgerAllocated = s.ledgerAllocated;
        p.windowStart = index; p.lastEpoch = epochCount;
    }
    function _endLegacy(uint256 id) internal {
        _syncLegacy(id, true); LegacyPosition storage p = legacyPositions[id]; _clear(_verifiedLegacy(p)); p.active = false;
        activeLegacyPosition[keccak256(abi.encode(p.ledger, p.series))] = 0;
        emit LegacyEnded(id, p.windowStart);
    }
    function legacyWindowBudget(uint256 id, uint256 windowId, uint256 epochId) public view returns (uint256) {
        require(epochId > 0 && epochId <= epochCount, LEGACY_UNKNOWN_EPOCH());
        LegacyCashWindow storage w = legacyWindows[id][windowId]; Epoch storage e = epochs[epochId];
        uint256 start = Math.max(e.start, w.start); uint256 end = Math.min(e.end, w.end);
        if (end <= start) return 0;
        // Cumulative differences, rather than independent per-epoch floors, conserve every atom.
        return Math.mulDiv(w.entitlement, end - w.start, w.end - w.start) - Math.mulDiv(w.entitlement, start - w.start, w.end - w.start);
    }
    function _fundLegacyEpochs(uint256 id, uint256 maxSteps) internal returns (uint256 funded) {
        require(maxSteps > 0 && maxSteps <= MAX_RECEIPT_ALLOCATIONS, LEGACY_BATCH_BOUND());
        LegacyPosition storage p = legacyPositions[id]; require(p.quantity > 0, LEGACY_UNKNOWN_POSITION());
        for (uint256 step; step < maxSteps && p.windowCursor < legacyWindows[id].length; ++step) {
            LegacyCashWindow storage w = legacyWindows[id][p.windowCursor];
            if (w.allocated == w.entitlement) { p.windowCursor++; continue; }
            require(w.nextEpoch > 0 && w.nextEpoch <= epochCount, LEGACY_EPOCH_GAP());
            uint256 epoch = w.nextEpoch; uint256 budget = legacyWindowBudget(id, p.windowCursor, epoch);
            require(w.epochAllocated <= budget, LEGACY_EPOCH_OVERALLOCATION());
            uint256 remaining = budget - w.epochAllocated;
            if (remaining == 0) { w.nextEpoch++; w.epochAllocated = 0; continue; }
            if (p.receiptCursor == legacyReceiptIds[id].length) break;
            bytes32 receipt = legacyReceiptIds[id][p.receiptCursor];
            uint256 amount = Math.min(remaining, receipts[receipt].unallocated);
            if (amount == 0) { p.receiptCursor++; continue; }
            uint256[] memory ids = new uint256[](1); ids[0] = epoch;
            uint256[] memory amounts = new uint256[](1); amounts[0] = amount;
            _allocateRewardCash(receipt, ids, amounts); w.allocated += amount; w.epochAllocated += amount; funded += amount;
            require(w.allocated <= w.entitlement, LEGACY_WINDOW_OVERALLOCATION());
        }
    }
}
