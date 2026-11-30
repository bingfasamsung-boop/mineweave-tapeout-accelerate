// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/FundedHRewards.sol";

/// @notice ABSTRACT candidate. No public receipt registration, custody, mint, rescue or activation.
/// Parent must prove genuine source cash and its bounded earning window before registration.
/// Two on-chain controller transactions attest an unresolved period; this remains a trust fallback.
abstract contract EmergencyFundedH is FundedHRewards {
    address public constant INCOME_PROPOSER = address(bytes20(hex"382e86e61b8c3ad6c32b8eefdf81c5e9819703e6"));
    address public constant INCOME_APPROVER = address(bytes20(hex"16d2869103597df844f3704a32c6600658de1b59"));
    uint256 public immutable emergencyDelay;
    uint256 public immutable emergencyLifetime;
    uint256 public immutable emergencyCashLimit;
    uint256 public nextIncomeProposal = 1;
    struct UnresolvedIncome {
        bytes32 sourceKey;
        bytes32 assetContext;
        bytes32 evidence;
        uint256 earliestIndex;
        uint256 latestIndex;
        uint256 cash;
        uint256 liveProposal;
        bool resolved;
    }
    struct IncomeProposal {
        bytes32 receipt;
        bytes32 digest;
        uint256 expiresAt;
        uint256 readyAt;
        bool confirmed;
        bool closed;
        uint256[] epochIds;
        uint256[] amounts;
    }
    mapping(bytes32 => UnresolvedIncome) public unresolvedIncome;
    // Stays consumed even after cancellation or recovery: one source payment must not be re-recorded.
    mapping(bytes32 => bytes32) public sourceIncomeReceipt;
    mapping(uint256 => IncomeProposal) private incomeProposals;
    event UnresolvedIncomeRegistered(bytes32 indexed receipt, address indexed source, bytes32 indexed sourceKey, bytes32 assetContext, bytes32 evidence, uint256 earliestIndex, uint256 latestIndex, uint256 cash);
    event IncomeProposed(uint256 indexed id, bytes32 indexed receipt, bytes32 digest, uint256 expiresAt, uint256[] epochIds, uint256[] amounts);
    event IncomeConfirmed(uint256 indexed id, bytes32 digest, uint256 readyAt);
    event IncomeCancelled(uint256 indexed id, address indexed actor);
    event IncomeResolved(bytes32 indexed receipt, uint256 indexed proposal, bool chainVerified, bytes32 evidence);

    constructor(uint256 delay_, uint256 lifetime_, uint256 cashLimit_) {
        require(delay_ >= 1 hours && delay_ <= 7 days && lifetime_ >= delay_ + 1 hours && lifetime_ <= 30 days && cashLimit_ > 0, "EMERGENCY_BAD_PARAMETERS");
        emergencyDelay = delay_; emergencyLifetime = lifetime_; emergencyCashLimit = cashLimit_;
    }

    // Neither a transient RPC failure nor an operator-supplied flag is an acceptable production proof.
    // These are REQUIRED production integration hooks, deliberately not implemented in this base.
    function _emergencyIntegrationReady() internal view virtual returns (bool);
    function _primaryAttributionUnavailable(bytes32 receipt) internal view virtual returns (bool);

    function incomeProposal(uint256 id) external view returns (bytes32 receipt, bytes32 digest, uint256 expiresAt, uint256 readyAt, bool confirmed, bool closed) {
        IncomeProposal storage p = incomeProposals[id];
        return (p.receipt, p.digest, p.expiresAt, p.readyAt, p.confirmed, p.closed);
    }
    function incomeProposalAllocation(uint256 id) external view returns (uint256[] memory ids, uint256[] memory amounts) {
        return (incomeProposals[id].epochIds, incomeProposals[id].amounts);
    }

    /// @dev Internal only. Parent must supply a CANONICAL source payment identity and verified
    /// asset/lifecycle context, not choose a fresh nonce to disguise the same real-world payment.
    /// Receipt must already have been captured by a verified source collector, never a donation sweep.
    function _registerUnresolvedIncome(bytes32 receiptId, address source, bytes32 sourceIdentity, bytes32 assetContext, uint256 earliest, uint256 latest, bytes32 evidence) internal {
        Receipt storage r = receipts[receiptId];
        require(source.code.length > 0 && sourceIdentity != bytes32(0) && assetContext != bytes32(0) && evidence != bytes32(0), "EMERGENCY_SOURCE_BINDING");
        require(r.exists && r.actualCash > 0 && r.actualCash == r.unallocated && r.actualCash <= emergencyCashLimit, "EMERGENCY_UNTOUCHED_CASH_ONLY");
        require(latest > earliest && latest <= lastEpochEnd && unresolvedIncome[receiptId].sourceKey == bytes32(0), "EMERGENCY_BAD_WINDOW_OR_RECEIPT");
        bytes32 sourceKey = keccak256(abi.encode(source, sourceIdentity));
        require(sourceIncomeReceipt[sourceKey] == bytes32(0), "EMERGENCY_SOURCE_ALREADY_REGISTERED");
        require(rewardToken.balanceOf(address(this)) >= reservedCash, "CASH_DEFICIT");
        sourceIncomeReceipt[sourceKey] = receiptId;
        unresolvedIncome[receiptId] = UnresolvedIncome(sourceKey, assetContext, evidence, earliest, latest, r.actualCash, 0, false);
        emit UnresolvedIncomeRegistered(receiptId, source, sourceKey, assetContext, evidence, earliest, latest, r.actualCash);
    }

    function _checkUnresolved(bytes32 receiptId) private view {
        UnresolvedIncome storage u = unresolvedIncome[receiptId]; Receipt storage r = receipts[receiptId];
        require(u.sourceKey != bytes32(0) && !u.resolved, "EMERGENCY_NOT_UNRESOLVED");
        require(r.exists && r.actualCash == u.cash && r.unallocated == u.cash, "EMERGENCY_RECEIPT_CHANGED");
        require(rewardToken.balanceOf(address(this)) >= reservedCash, "CASH_DEFICIT");
    }
    function _validateAllocation(bytes32 receiptId, uint256[] memory ids, uint256[] memory amounts) private view {
        require(ids.length > 0 && ids.length <= MAX_RECEIPT_ALLOCATIONS && ids.length == amounts.length, "EMERGENCY_BAD_BATCH");
        UnresolvedIncome storage u = unresolvedIncome[receiptId]; uint256 sum;
        for (uint256 i; i < ids.length; ++i) {
            require(ids[i] > 0 && ids[i] <= epochCount && (i == 0 || ids[i] > ids[i - 1]) && amounts[i] > 0, "EMERGENCY_BAD_EPOCH_ORDER");
            Epoch storage e = epochs[ids[i]];
            require(e.start >= u.earliestIndex && e.end <= u.latestIndex && e.weight > 0, "EMERGENCY_OUTSIDE_EARNING_WINDOW");
            sum += amounts[i];
        }
        require(sum == u.cash, "EMERGENCY_EXACT_CASH_REQUIRED");
    }

    function proposeIncome(bytes32 receiptId, uint256[] calldata ids, uint256[] calldata amounts) external nonReentrant returns (uint256 id) {
        require(msg.sender == INCOME_PROPOSER, "INCOME_PROPOSER_ONLY");
        require(_emergencyIntegrationReady() && _primaryAttributionUnavailable(receiptId), "EMERGENCY_PRIMARY_HAS_PRIORITY");
        _checkUnresolved(receiptId); _validateAllocation(receiptId, ids, amounts);
        UnresolvedIncome storage u = unresolvedIncome[receiptId];
        if (u.liveProposal != 0) require(incomeProposals[u.liveProposal].closed || block.timestamp > incomeProposals[u.liveProposal].expiresAt, "EMERGENCY_LIVE_PROPOSAL");
        id = nextIncomeProposal++; IncomeProposal storage p = incomeProposals[id];
        p.receipt = receiptId; p.expiresAt = block.timestamp + emergencyLifetime;
        // On-chain approvals: domain, nonce and complete immutable terms are committed in one digest.
        // No off-chain EIP-712 signature, arbitrary call target, beneficiary or raw call is accepted.
        p.digest = keccak256(abi.encode(block.chainid, address(this), id, receiptId, u.sourceKey, u.assetContext, u.evidence, u.earliestIndex, u.latestIndex, u.cash, ids, amounts, p.expiresAt, emergencyDelay));
        p.epochIds = ids; p.amounts = amounts; u.liveProposal = id;
        emit IncomeProposed(id, receiptId, p.digest, p.expiresAt, ids, amounts);
    }
    function confirmIncome(uint256 id, bytes32 expectedDigest) external nonReentrant {
        require(msg.sender == INCOME_APPROVER, "INCOME_APPROVER_ONLY");
        IncomeProposal storage p = incomeProposals[id];
        require(p.digest != bytes32(0) && p.digest == expectedDigest && !p.closed && !p.confirmed, "EMERGENCY_WRONG_OR_CLOSED_PROPOSAL");
        require(unresolvedIncome[p.receipt].liveProposal == id && block.timestamp + emergencyDelay <= p.expiresAt, "EMERGENCY_EXPIRED_OR_REPLACED");
        require(_emergencyIntegrationReady() && _primaryAttributionUnavailable(p.receipt), "EMERGENCY_PRIMARY_HAS_PRIORITY");
        _checkUnresolved(p.receipt);
        p.confirmed = true; p.readyAt = block.timestamp + emergencyDelay;
        emit IncomeConfirmed(id, p.digest, p.readyAt);
    }
    function cancelIncome(uint256 id) external nonReentrant {
        require(msg.sender == INCOME_PROPOSER || msg.sender == INCOME_APPROVER, "INCOME_CONTROLLER_ONLY");
        IncomeProposal storage p = incomeProposals[id]; require(p.digest != bytes32(0) && !p.closed, "EMERGENCY_WRONG_OR_CLOSED_PROPOSAL");
        p.closed = true; emit IncomeCancelled(id, msg.sender);
    }
    function executeIncome(uint256 id, bytes32 expectedDigest) external nonReentrant {
        IncomeProposal storage p = incomeProposals[id];
        require(p.digest != bytes32(0) && p.digest == expectedDigest && p.confirmed && !p.closed, "EMERGENCY_WRONG_OR_CLOSED_PROPOSAL");
        require(unresolvedIncome[p.receipt].liveProposal == id && block.timestamp >= p.readyAt && block.timestamp <= p.expiresAt, "EMERGENCY_TIME_OR_REPLACEMENT");
        require(_emergencyIntegrationReady() && _primaryAttributionUnavailable(p.receipt), "EMERGENCY_PRIMARY_HAS_PRIORITY");
        _checkUnresolved(p.receipt); _validateAllocation(p.receipt, p.epochIds, p.amounts);
        p.closed = true; unresolvedIncome[p.receipt].resolved = true;
        _allocateRewardCash(p.receipt, p.epochIds, p.amounts);
        emit IncomeResolved(p.receipt, id, false, unresolvedIncome[p.receipt].evidence);
    }

    /// @dev Parent may call ONLY AFTER independently proving this exact receipt/window/allocation.
    /// No signature can override such a proof. Primary resolution invalidates the queued backup.
    function _resolveIncomeByChainProof(bytes32 receiptId, uint256[] memory ids, uint256[] memory amounts, bytes32 proofEvidence) internal {
        require(proofEvidence != bytes32(0), "EMERGENCY_EMPTY_PRIMARY_EVIDENCE");
        _checkUnresolved(receiptId); _validateAllocation(receiptId, ids, amounts);
        UnresolvedIncome storage u = unresolvedIncome[receiptId]; u.resolved = true;
        if (u.liveProposal != 0 && !incomeProposals[u.liveProposal].closed) {
            incomeProposals[u.liveProposal].closed = true;
            emit IncomeCancelled(u.liveProposal, address(this));
        }
        _allocateRewardCash(receiptId, ids, amounts);
        emit IncomeResolved(receiptId, u.liveProposal, true, proofEvidence);
    }
}
