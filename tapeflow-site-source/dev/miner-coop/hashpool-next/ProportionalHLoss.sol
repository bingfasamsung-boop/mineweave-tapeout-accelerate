// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/FundedHRewards.sol";

/// @notice Bounded all-holder loss accounting, NOT production custody or a loss-proof oracle.
/// Final parent must prove the exact backing loss, enforce fixed dual-controller authority,
/// and freeze BOTH clock hooks at lossIndex while a session is active. No rescue authority here.
abstract contract ProportionalHLoss is FundedHRewards {
    uint256 public constant MAX_LOSS_BATCH = 32;
    uint256 public lossEpoch;
    bool public lossActive;
    bool private lossBurning;
    struct LossSession {
        bytes32 context;
        uint256 index;
        uint256 originalSupply;
        uint256 targetBurn;
        uint256 processedSupply;
        uint256 burned;
        bool completed;
    }
    mapping(uint256 => LossSession) public losses;
    mapping(uint256 => mapping(address => bool)) public lossAccountProcessed;
    event LossStarted(uint256 indexed epoch, bytes32 indexed context, uint256 index, uint256 originalSupply, uint256 targetBurn);
    event LossAccountProcessed(uint256 indexed epoch, address indexed user, uint256 oldBalance, uint256 burned, uint256 cumulativeOldBalances);
    event LossCompleted(uint256 indexed epoch, uint256 remainingSupply);

    // Internal proof hook: caller-entered loss amounts or an RPC failure are not verification.
    // The final custody parent must check canonical assets, loss/authority state and replay identity.
    function _assertBackingLoss(uint256 amount, bytes32 context, uint256 index, uint256 supply) internal view virtual;
    function _otherHMovementAllowed() internal view virtual returns (bool);

    // Deliberately final: a derived parent cannot waive this freeze through this hook.
    // The scoped burn flag never surrounds an untrusted external call.
    function _ownershipChangeAllowed() internal view override returns (bool) {
        return lossBurning || (!lossActive && _otherHMovementAllowed());
    }
    function _frozenLossIndex() internal view returns (uint256) {
        require(lossActive, "LOSS_NOT_ACTIVE"); return losses[lossEpoch].index;
    }
    function _startVerifiedLoss(uint256 amount, bytes32 context) internal returns (uint256 id) {
        require(!lossActive && context != bytes32(0), "LOSS_ALREADY_ACTIVE_OR_EMPTY_CONTEXT");
        uint256 supply = totalSupply();
        require(amount > 0 && amount <= supply, "LOSS_INVALID_AMOUNT");
        uint256 index = _checkpointYieldIndex();
        require(index >= lastObservedIndex && index <= MAX_YIELD_INDEX, "LOSS_INVALID_INDEX");
        _assertBackingLoss(amount, context, index, supply);
        // Economic change is at this ONE boundary, not at each keeper's later batch timestamp.
        if (index > lastEpochEnd) _closeRewardEpoch();
        require(_checkpointYieldIndex() == index, "LOSS_BOUNDARY_INDEX_CHANGED");
        id = ++lossEpoch; lossActive = true;
        losses[id] = LossSession(context, index, supply, amount, 0, 0, false);
        emit LossStarted(id, context, index, supply, amount);
    }

    /// @notice Permissionless work only. Caller cannot choose the loss ratio or beneficiary.
    /// No permanent holder array: ordinary transfers remain independent of holder count.
    /// All old balances must sum EXACTLY to the frozen supply before the session can finish.
    function processLoss(address[] calldata users) external nonReentrant {
        require(lossActive && users.length > 0 && users.length <= MAX_LOSS_BATCH, "LOSS_BAD_BATCH");
        LossSession storage s = losses[lossEpoch];
        require(_checkpointYieldIndex() == s.index, "LOSS_CLOCK_NOT_FROZEN");
        for (uint256 i; i < users.length; ++i) {
            address user = users[i];
            require(user != address(0) && !lossAccountProcessed[lossEpoch][user], "LOSS_ACCOUNT_ALREADY_PROCESSED_OR_ZERO");
            uint256 oldBalance = balanceOf(user);
            require(oldBalance > 0 && oldBalance <= s.originalSupply - s.processedSupply, "LOSS_NO_FROZEN_BALANCE");
            lossAccountProcessed[lossEpoch][user] = true;
            s.processedSupply += oldBalance;
            // Difference of cumulative floors: exact TOTAL target, each account's deviation
            // from ideal proportional loss is strictly below ONE H atomic unit, not one H.
            uint256 cumulative = Math.mulDiv(s.processedSupply, s.targetBurn, s.originalSupply);
            uint256 amount = cumulative - s.burned;
            s.burned = cumulative;
            if (amount > 0) {
                lossBurning = true; _burn(user, amount); lossBurning = false;
            }
            emit LossAccountProcessed(lossEpoch, user, oldBalance, amount, s.processedSupply);
        }
        require(_checkpointYieldIndex() == s.index && totalSupply() == s.originalSupply - s.burned, "LOSS_ACCOUNTING_CHANGED");
        if (s.processedSupply == s.originalSupply) {
            require(s.burned == s.targetBurn, "LOSS_INCOMPLETE_BURN");
            s.completed = true; lossActive = false;
            emit LossCompleted(lossEpoch, totalSupply());
        }
    }
}
