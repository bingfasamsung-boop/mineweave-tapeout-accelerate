// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionLegacyIncome.sol";
import "hashpool-next/ProductionIncomeCore.sol";
/// @notice Fixed linked old-ledger allocation implementation. No operator-selected income periods.
library LegacyIncomeModule {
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
    struct Store {
        uint256 next;
        mapping(uint256 => ProductionLegacyIncome.LegacyPosition) positions;
        mapping(bytes32 => uint256) active;
        mapping(uint256 => ProductionLegacyIncome.LegacyCashWindow[]) windows;
        mapping(uint256 => bytes32[]) receiptIds;
    }
    event LegacyTracked(uint256 indexed id, address indexed ledger, uint256 indexed series, uint256 quantity, uint256 totalShares, uint256 power, uint256 index);
    event LegacyWindowCaptured(uint256 indexed id, bytes32 indexed receipt, uint256 start, uint256 end, uint256 actualCash, uint256 sourcePaidDelta);
    event LegacyEntitlementRecorded(uint256 indexed id, uint256 indexed window, uint256 start, uint256 end, uint256 actualOldLedgerAllocation);
    event LegacyExtraLedgerCashObserved(uint256 indexed id, uint256 wholeSeriesExcess, uint256 start, uint256 end);
    event LegacyEnded(uint256 indexed id, uint256 index);
    event LegacyLossRetired(uint256 indexed id, uint256 index, uint256 unpaidHistoricalCash);
    function _core() private view returns (IProductionIncomeCore) { return IProductionIncomeCore(address(this)); }
    function _exists(bytes32 receipt) private view returns (bool found) { (,,found) = _core().receipts(receipt); }
    function _unallocated(bytes32 receipt) private view returns (uint256 amount) { (,amount,) = _core().receipts(receipt); }
    function _freshLegacyIndex() private returns (uint256 index) {
        index = _core().moduleCheckpoint();
        require(index >= _core().lastObservedIndex() && index <= 1e44, LEGACY_INDEX_RANGE());
    }
    function _clear(ProductionLegacyIncome.LegacyState memory s) private pure {
        _sourceClear(s); require(s.owedToPool == 0, LEGACY_WINDOW_NOT_CLEARED());
    }
    function _sourceClear(ProductionLegacyIncome.LegacyState memory s) private pure {
        // Preserve the old ledger's indivisible dust convention: less than one BEM atom
        // attributable to these units cannot be claimed now. Do not permanently block a
        // deposit/exit over that unclaimable fraction, or invent a funded old H debt for it.
        require(s.quantity > 0 && s.totalShares > 0 && Math.mulDiv(s.sourcePending + s.vaultCash + s.ledgerDust, s.quantity, s.totalShares) == 0, LEGACY_WINDOW_NOT_CLEARED());
    }
    function _validateState(ProductionLegacyIncome.LegacyPosition storage p, ProductionLegacyIncome.LegacyState memory s) private view {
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
    function _verifiedLegacy(ProductionLegacyIncome.LegacyPosition storage p) private view returns (ProductionLegacyIncome.LegacyState memory s) {
        s = IProductionLegacyBridge(address(this)).moduleReadLegacy(p.ledger, p.series); _validateState(p, s);
    }
    function _trackLegacy(Store storage data, address ledger, uint256 series) public returns (uint256 id, uint256 hPower) {
        bytes32 key = keccak256(abi.encode(ledger, series)); require(data.active[key] == 0, LEGACY_ALREADY_ACTIVE());
        uint256 index = _freshLegacyIndex(); ProductionLegacyIncome.LegacyState memory s = IProductionLegacyBridge(address(this)).moduleReadLegacy(ledger, series);
        require(ledger.code.length > 0 && s.eligible && s.asset != bytes32(0) && s.vault != address(0) && s.wholePower > 0 && s.wholePower <= type(uint128).max && s.quantity > 0 && s.quantity <= s.totalShares && s.totalShares <= 20, LEGACY_BAD_ENTRY());
        _clear(s);
        // Align start with a supply boundary even if this is the first legacy entry.
        if (_core().totalSupply() > 0 && index > _core().lastEpochEnd()) _core().moduleCloseEpoch();
        hPower = Math.mulDiv(s.wholePower * 1e18, s.quantity, s.totalShares);
        require(hPower > 0, LEGACY_ZERO_H()); id = ++data.next;
        ProductionLegacyIncome.LegacyPosition storage p = data.positions[id];
        p.ledger = ledger; p.series = series; p.asset = s.asset; p.vault = s.vault;
        p.wholePower = s.wholePower; p.quantity = s.quantity; p.totalShares = s.totalShares;
        p.accountedPaid = s.paidToPool; p.accountedAllocated = s.paidToPool; p.sourcePaid = s.sourcePaid; p.ledgerGross = s.ledgerGross; p.ledgerAllocated = s.ledgerAllocated;
        p.windowStart = index; p.lastEpoch = _core().epochCount(); p.active = true;
        data.active[key] = id;
        emit LegacyTracked(id, ledger, series, s.quantity, s.totalShares, hPower, index);
    }
    function _syncLegacy(Store storage data, uint256 id, bool collect) public returns (uint256 cash) {
        ProductionLegacyIncome.LegacyPosition storage p = data.positions[id]; require(p.active, LEGACY_NOT_ACTIVE());
        uint256 index = _freshLegacyIndex(); ProductionLegacyIncome.LegacyState memory s = _verifiedLegacy(p);
        if (collect) {
            uint256 beforeCash = IERC20(_core().rewardToken()).balanceOf(address(this)); uint256 beforePaid = s.paidToPool;
            IProductionLegacyBridge(address(this)).moduleCollectLegacy(p.ledger, p.series);
            require(_freshLegacyIndex() == index, LEGACY_INDEX_CHANGED_DURING_COLLECTION());
            s = _verifiedLegacy(p); uint256 afterCash = IERC20(_core().rewardToken()).balanceOf(address(this));
            require(afterCash >= beforeCash && afterCash - beforeCash == s.paidToPool - beforePaid, LEGACY_DIRECT_PAYMENT_MISMATCH());
        }
        return _recordState(data,id,index,s,false);
    }
    function _recordState(Store storage data, uint256 id, uint256 index, ProductionLegacyIncome.LegacyState memory s,bool retiredSource) private returns(uint256 cash) {
        ProductionLegacyIncome.LegacyPosition storage p = data.positions[id];
        _validateState(p,s);
        if(retiredSource){
            // Only the fixed canonical-revocation reader may take this path.
            // MAX_UINT remains opaque; do not add it to cash, call it zero, or
            // accrue hypothetical rewards. Settle actual old-vault cash/dust
            // and preserve confirmed old-ledger allocations/debt instead.
            require(s.sourcePending==0||s.sourcePending==type(uint256).max,LEGACY_WINDOW_NOT_CLEARED());
            require(s.quantity>0&&s.totalShares>0&&Math.mulDiv(s.vaultCash+s.ledgerDust,s.quantity,s.totalShares)==0,LEGACY_WINDOW_NOT_CLEARED());
        }else _sourceClear(s);
        // A confirmed allocation in the actual old ledger is NOT a hypothetical estimate.
        // Record its historical window even if payment failed, but reserve/fund ONLY real cash.
        // Later old-debt payment therefore funds that earlier window, not current H owners.
        uint256 entitlement = s.paidToPool + s.owedToPool - p.accountedAllocated;
        cash = s.paidToPool - p.accountedPaid;
        require(IERC20(_core().rewardToken()).balanceOf(address(this)) >= _core().reservedCash() + cash, LEGACY_CASH_NOT_RECEIVED());
        if (index > _core().lastEpochEnd()) _core().moduleCloseEpoch();
        uint256 extra = (s.ledgerGross - p.ledgerGross) - (s.sourcePaid - p.sourcePaid);
        if (extra > 0) emit LegacyExtraLedgerCashObserved(id, extra, p.windowStart, index);
        if (entitlement > 0) {
            require(index > p.windowStart, LEGACY_CASH_WITHOUT_EARNING_INTERVAL());
            uint256 windowId = data.windows[id].length;
            data.windows[id].push(ProductionLegacyIncome.LegacyCashWindow(p.windowStart, index, entitlement, p.lastEpoch + 1, 0, 0));
            emit LegacyEntitlementRecorded(id, windowId, p.windowStart, index, entitlement);
        }
        if (cash > 0) {
            bytes32 receipt = keccak256(abi.encode(address(this), id, p.accountedPaid, s.paidToPool, p.windowStart, index));
            require(!_exists(receipt), LEGACY_RECEIPT_REPLAY());
            _core().moduleRecordCash(receipt, cash);
            data.receiptIds[id].push(receipt);
            emit LegacyWindowCaptured(id, receipt, p.windowStart, index, cash, s.sourcePaid - p.sourcePaid);
        }
        // A zero-atom old-ledger allocation creates NO hypothetical debt or budget. Old ledger
        // indivisible unallocated dust stays in that ledger and follows its existing rules.
        p.accountedPaid = s.paidToPool; p.accountedAllocated = s.paidToPool + s.owedToPool; p.sourcePaid = s.sourcePaid; p.ledgerGross = s.ledgerGross; p.ledgerAllocated = s.ledgerAllocated;
        p.windowStart = index; p.lastEpoch = _core().epochCount();
    }
    /// @dev Final self-only loss bridge supplies a state read from the fixed revoked-source
    /// reader, not controller data. Record confirmed old allocation/debt before retirement.
    /// Already-funded windows and late payment of these exact old debts remain usable.
    function retireVerifiedLoss(Store storage data,uint256 id,uint256 index,ProductionLegacyIncome.LegacyState memory s) public {
        ProductionLegacyIncome.LegacyPosition storage p=data.positions[id]; require(p.active,LEGACY_NOT_ACTIVE());
        _recordState(data,id,index,s,true);p.active=false;delete data.active[keccak256(abi.encode(p.ledger,p.series))];
        emit LegacyLossRetired(id,index,p.accountedAllocated-p.accountedPaid);
    }
    function recoverRetiredCash(Store storage data,uint256 id,ProductionLegacyIncome.LegacyState memory s) public returns(uint256 cash) {
        ProductionLegacyIncome.LegacyPosition storage p=data.positions[id];
        require(p.quantity>0&&!p.active&&s.asset==p.asset&&s.vault==p.vault&&s.quantity==p.quantity&&s.totalShares==p.totalShares,LEGACY_CUSTODY_OR_TERMS_CHANGED());
        require(s.paidToPool>=p.accountedPaid&&s.paidToPool+s.owedToPool==p.accountedAllocated,LEGACY_UNSUPPORTED_ALLOCATION());
        cash=s.paidToPool-p.accountedPaid;
        if(cash==0)return 0;
        require(IERC20(_core().rewardToken()).balanceOf(address(this))>=_core().reservedCash()+cash,LEGACY_CASH_NOT_RECEIVED());
        bytes32 receipt=keccak256(abi.encode(address(this),"retired-legacy-debt",id,p.accountedPaid,s.paidToPool));
        require(!_exists(receipt),LEGACY_RECEIPT_REPLAY());_core().moduleRecordCash(receipt,cash);data.receiptIds[id].push(receipt);
        p.accountedPaid=s.paidToPool;emit LegacyWindowCaptured(id,receipt,p.windowStart,p.windowStart,cash,0);
    }
    function _endLegacy(Store storage data, uint256 id) public {
        _syncLegacy(data, id, true); ProductionLegacyIncome.LegacyPosition storage p = data.positions[id]; _clear(_verifiedLegacy(p)); p.active = false;
        data.active[keccak256(abi.encode(p.ledger, p.series))] = 0;
        emit LegacyEnded(id, p.windowStart);
    }
    function legacyWindowBudget(Store storage data, uint256 id, uint256 windowId, uint256 epochId) public view returns (uint256) {
        require(epochId > 0 && epochId <= _core().epochCount(), LEGACY_UNKNOWN_EPOCH());
        ProductionLegacyIncome.LegacyCashWindow storage w = data.windows[id][windowId]; (uint256 epochStart, uint256 epochEnd,,,) = _core().epochs(epochId);
        uint256 start = Math.max(epochStart, w.start); uint256 end = Math.min(epochEnd, w.end);
        if (end <= start) return 0;
        // Cumulative differences, rather than independent per-epoch floors, conserve every atom.
        return Math.mulDiv(w.entitlement, end - w.start, w.end - w.start) - Math.mulDiv(w.entitlement, start - w.start, w.end - w.start);
    }
    function _fundLegacyEpochs(Store storage data, uint256 id, uint256 maxSteps) public returns (uint256 funded) {
        require(maxSteps > 0 && maxSteps <= 16, LEGACY_BATCH_BOUND());
        ProductionLegacyIncome.LegacyPosition storage p = data.positions[id]; require(p.quantity > 0, LEGACY_UNKNOWN_POSITION());
        for (uint256 step; step < maxSteps && p.windowCursor < data.windows[id].length; ++step) {
            ProductionLegacyIncome.LegacyCashWindow storage w = data.windows[id][p.windowCursor];
            if (w.allocated == w.entitlement) { p.windowCursor++; continue; }
            require(w.nextEpoch > 0 && w.nextEpoch <= _core().epochCount(), LEGACY_EPOCH_GAP());
            uint256 epoch = w.nextEpoch; uint256 budget = legacyWindowBudget(data, id, p.windowCursor, epoch);
            require(w.epochAllocated <= budget, LEGACY_EPOCH_OVERALLOCATION());
            uint256 remaining = budget - w.epochAllocated;
            if (remaining == 0) { w.nextEpoch++; w.epochAllocated = 0; continue; }
            if (p.receiptCursor == data.receiptIds[id].length) break;
            bytes32 receipt = data.receiptIds[id][p.receiptCursor];
            uint256 amount = Math.min(remaining, _unallocated(receipt));
            if (amount == 0) { p.receiptCursor++; continue; }
            uint256[] memory ids = new uint256[](1); ids[0] = epoch;
            uint256[] memory amounts = new uint256[](1); amounts[0] = amount;
            _core().moduleAllocate(receipt, ids, amounts); w.allocated += amount; w.epochAllocated += amount; funded += amount;
            require(w.allocated <= w.entitlement, LEGACY_WINDOW_OVERALLOCATION());
        }
    }
}
