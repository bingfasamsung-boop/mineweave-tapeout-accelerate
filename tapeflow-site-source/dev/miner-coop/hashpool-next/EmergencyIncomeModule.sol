// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionEmergencyIncome.sol";
import "hashpool-next/FundedHRewards.sol";
/// @notice Compiler-linked immutable policy; no custody or upgrade/configuration authority.
library EmergencyIncomeModule {
    address private constant INCOME_PROPOSER = address(bytes20(hex"382e86e61b8c3ad6c32b8eefdf81c5e9819703e6"));
    address private constant INCOME_APPROVER = address(bytes20(hex"16d2869103597df844f3704a32c6600658de1b59"));
    struct Store { uint256 next; mapping(bytes32=>ProductionEmergencyIncome.UnresolvedIncome) unresolved; mapping(bytes32=>bytes32) sourceReceipts; mapping(uint256=>ProductionEmergencyIncome.IncomeProposal) proposals; }
    event UnresolvedIncomeRegistered(bytes32 indexed receipt, address indexed source, bytes32 indexed sourceKey, bytes32 assetContext, bytes32 evidence, uint256 earliestIndex, uint256 latestIndex, uint256 cash);
    event IncomeProposed(uint256 indexed id, bytes32 indexed receipt, bytes32 digest, uint256 expiresAt, uint256[] epochIds, uint256[] amounts);
    event IncomeConfirmed(uint256 indexed id, bytes32 digest, uint256 readyAt);
    event IncomeCancelled(uint256 indexed id, address indexed actor);
    event IncomeResolved(bytes32 indexed receipt, uint256 indexed proposal, bool chainVerified, bytes32 evidence);


    function _core() private view returns(IProductionEmergencyBridge) { return IProductionEmergencyBridge(address(this)); }
    function _receipt(bytes32 id) private view returns(FundedHRewards.Receipt memory r) { (r.actualCash,r.unallocated,r.exists)=_core().receipts(id); }
    function _epoch(uint256 id) private view returns(FundedHRewards.Epoch memory e) { (e.start,e.end,e.weight,e.funded,e.paid)=_core().epochs(id); }
    function register(Store storage data, bytes32 receiptId, address source, bytes32 sourceIdentity, bytes32 assetContext, uint256 earliest, uint256 latest, bytes32 evidence) public {
        FundedHRewards.Receipt memory r = _receipt(receiptId);
        require(source.code.length > 0 && sourceIdentity != bytes32(0) && assetContext != bytes32(0) && evidence != bytes32(0), "EMERGENCY_SOURCE_BINDING");
        require(r.exists && r.actualCash > 0 && r.actualCash == r.unallocated && r.actualCash <= _core().emergencyCashLimit(), "EMERGENCY_UNTOUCHED_CASH_ONLY");
        require(latest > earliest && latest <= _core().lastEpochEnd() && data.unresolved[receiptId].sourceKey == bytes32(0), "EMERGENCY_BAD_WINDOW_OR_RECEIPT");
        bytes32 sourceKey = keccak256(abi.encode(source, sourceIdentity));
        require(data.sourceReceipts[sourceKey] == bytes32(0), "EMERGENCY_SOURCE_ALREADY_REGISTERED");
        require(IERC20(_core().rewardToken()).balanceOf(_core().incomeCustodyAddress()) >= _core().reservedCash(), "CASH_DEFICIT");
        data.sourceReceipts[sourceKey] = receiptId;
        data.unresolved[receiptId] = ProductionEmergencyIncome.UnresolvedIncome(sourceKey, assetContext, evidence, earliest, latest, r.actualCash, 0, false);
        emit UnresolvedIncomeRegistered(receiptId, source, sourceKey, assetContext, evidence, earliest, latest, r.actualCash);
    }

    function _checkUnresolved(Store storage data, bytes32 receiptId) private view {
        ProductionEmergencyIncome.UnresolvedIncome storage u = data.unresolved[receiptId]; FundedHRewards.Receipt memory r = _receipt(receiptId);
        require(u.sourceKey != bytes32(0) && !u.resolved, "EMERGENCY_NOT_UNRESOLVED");
        require(r.exists && r.actualCash == u.cash && r.unallocated == u.cash, "EMERGENCY_RECEIPT_CHANGED");
        require(IERC20(_core().rewardToken()).balanceOf(_core().incomeCustodyAddress()) >= _core().reservedCash(), "CASH_DEFICIT");
    }
    function _validateAllocation(Store storage data, bytes32 receiptId, uint256[] memory ids, uint256[] memory amounts) private view {
        require(ids.length > 0 && ids.length <= 16 && ids.length == amounts.length, "EMERGENCY_BAD_BATCH");
        ProductionEmergencyIncome.UnresolvedIncome storage u = data.unresolved[receiptId]; uint256 sum;
        for (uint256 i; i < ids.length; ++i) {
            require(ids[i] > 0 && ids[i] <= _core().epochCount() && (i == 0 || ids[i] > ids[i - 1]) && amounts[i] > 0, "EMERGENCY_BAD_EPOCH_ORDER");
            FundedHRewards.Epoch memory e = _epoch(ids[i]);
            require(e.start >= u.earliestIndex && e.end <= u.latestIndex && e.weight > 0, "EMERGENCY_OUTSIDE_EARNING_WINDOW");
            sum += amounts[i];
        }
        require(sum == u.cash, "EMERGENCY_EXACT_CASH_REQUIRED");
    }

    function propose(Store storage data, bytes32 receiptId, uint256[] calldata ids, uint256[] calldata amounts) public returns (uint256 id) {
        require(msg.sender == INCOME_PROPOSER, "INCOME_PROPOSER_ONLY");
        require(_core().moduleEmergencyReady() && _core().modulePrimaryUnavailable(receiptId), "EMERGENCY_PRIMARY_HAS_PRIORITY");
        _checkUnresolved(data, receiptId); _validateAllocation(data, receiptId, ids, amounts);
        ProductionEmergencyIncome.UnresolvedIncome storage u = data.unresolved[receiptId];
        if (u.liveProposal != 0) require(data.proposals[u.liveProposal].closed || block.timestamp > data.proposals[u.liveProposal].expiresAt, "EMERGENCY_LIVE_PROPOSAL");
        id = ++data.next; ProductionEmergencyIncome.IncomeProposal storage p = data.proposals[id];
        p.receipt = receiptId; p.expiresAt = block.timestamp + _core().emergencyLifetime();
        // On-chain approvals: domain, nonce and complete immutable terms are committed in one digest.
        // No off-chain EIP-712 signature, arbitrary call target, beneficiary or raw call is accepted.
        p.digest = keccak256(abi.encode(block.chainid, address(this), id, receiptId, u.sourceKey, u.assetContext, u.evidence, u.earliestIndex, u.latestIndex, u.cash, ids, amounts, p.expiresAt, _core().emergencyDelay()));
        p.epochIds = ids; p.amounts = amounts; u.liveProposal = id;
        emit IncomeProposed(id, receiptId, p.digest, p.expiresAt, ids, amounts);
    }
    function confirm(Store storage data, uint256 id, bytes32 expectedDigest) public {
        require(msg.sender == INCOME_APPROVER, "INCOME_APPROVER_ONLY");
        ProductionEmergencyIncome.IncomeProposal storage p = data.proposals[id];
        require(p.digest != bytes32(0) && p.digest == expectedDigest && !p.closed && !p.confirmed, "EMERGENCY_WRONG_OR_CLOSED_PROPOSAL");
        require(data.unresolved[p.receipt].liveProposal == id && block.timestamp + _core().emergencyDelay() <= p.expiresAt, "EMERGENCY_EXPIRED_OR_REPLACED");
        require(_core().moduleEmergencyReady() && _core().modulePrimaryUnavailable(p.receipt), "EMERGENCY_PRIMARY_HAS_PRIORITY");
        _checkUnresolved(data, p.receipt);
        p.confirmed = true; p.readyAt = block.timestamp + _core().emergencyDelay();
        emit IncomeConfirmed(id, p.digest, p.readyAt);
    }
    function cancel(Store storage data, uint256 id) public {
        require(msg.sender == INCOME_PROPOSER || msg.sender == INCOME_APPROVER, "INCOME_CONTROLLER_ONLY");
        ProductionEmergencyIncome.IncomeProposal storage p = data.proposals[id]; require(p.digest != bytes32(0) && !p.closed, "EMERGENCY_WRONG_OR_CLOSED_PROPOSAL");
        p.closed = true; emit IncomeCancelled(id, msg.sender);
    }
    function execute(Store storage data, uint256 id, bytes32 expectedDigest) public {
        ProductionEmergencyIncome.IncomeProposal storage p = data.proposals[id];
        require(p.digest != bytes32(0) && p.digest == expectedDigest && p.confirmed && !p.closed, "EMERGENCY_WRONG_OR_CLOSED_PROPOSAL");
        require(data.unresolved[p.receipt].liveProposal == id && block.timestamp >= p.readyAt && block.timestamp <= p.expiresAt, "EMERGENCY_TIME_OR_REPLACEMENT");
        require(_core().moduleEmergencyReady() && _core().modulePrimaryUnavailable(p.receipt), "EMERGENCY_PRIMARY_HAS_PRIORITY");
        _checkUnresolved(data, p.receipt); _validateAllocation(data, p.receipt, p.epochIds, p.amounts);
        p.closed = true; data.unresolved[p.receipt].resolved = true;
        _core().moduleAllocate(p.receipt, p.epochIds, p.amounts);
        emit IncomeResolved(p.receipt, id, false, data.unresolved[p.receipt].evidence);
    }

    /// @dev Parent may call ONLY AFTER independently proving this exact receipt/window/allocation.
    /// No signature can override such a proof. Primary resolution invalidates the queued backup.
    function resolvePrimary(Store storage data, bytes32 receiptId, uint256[] memory ids, uint256[] memory amounts, bytes32 proofEvidence) public {
        require(proofEvidence != bytes32(0), "EMERGENCY_EMPTY_PRIMARY_EVIDENCE");
        _checkUnresolved(data, receiptId); _validateAllocation(data, receiptId, ids, amounts);
        ProductionEmergencyIncome.UnresolvedIncome storage u = data.unresolved[receiptId]; u.resolved = true;
        if (u.liveProposal != 0 && !data.proposals[u.liveProposal].closed) {
            data.proposals[u.liveProposal].closed = true;
            emit IncomeCancelled(u.liveProposal, address(this));
        }
        _core().moduleAllocate(receiptId, ids, amounts);
        emit IncomeResolved(receiptId, u.liveProposal, true, proofEvidence);
    }

}
