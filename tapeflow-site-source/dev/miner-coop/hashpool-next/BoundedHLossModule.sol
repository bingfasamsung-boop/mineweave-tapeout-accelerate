// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";

interface ILossPool {
    function totalSupply() external view returns (uint256);
    function balanceOf(address) external view returns (uint256);
    function burnLossFromModule(address, uint256) external;
}

/// @notice Immutable NON-CUSTODIAL loss arithmetic/work module. No owner, upgrades, rescue or fees.
/// Only its fixed pool starts a proved loss; anyone may do bounded work. Holds no miners or BEM.
contract BoundedHLossModule is ReentrancyGuard {
    uint256 public constant MAX_LOSS_BATCH = 32;
    ILossPool public immutable pool;
    uint256 public lossEpoch;
    bool public active;
    struct LossSession {
        bytes32 context;
        uint256 index;
        uint256 originalSupply;
        uint256 targetBurn;
        uint256 processedSupply;
        uint256 burned;
        bool completed;
    }
    mapping(uint256 => LossSession) private sessions;
    mapping(uint256 => mapping(address => bool)) public accountProcessed;
    event LossStarted(uint256 indexed epoch, bytes32 indexed context, uint256 index, uint256 originalSupply, uint256 targetBurn);
    event LossAccountProcessed(uint256 indexed epoch, address indexed user, uint256 oldBalance, uint256 burned, uint256 cumulativeOldBalances);
    event LossCompleted(uint256 indexed epoch, uint256 remainingSupply);
    constructor(address pool_) { require(pool_ != address(0), "LOSS_POOL_REQUIRED"); pool = ILossPool(pool_); }
    function session(uint256 id) external view returns (LossSession memory) { return sessions[id]; }
    function frozenIndex() external view returns (uint256) { require(active, "LOSS_NOT_ACTIVE"); return sessions[lossEpoch].index; }
    function start(uint256 amount, bytes32 context, uint256 index, uint256 supply) external nonReentrant {
        require(msg.sender == address(pool), "LOSS_FIXED_POOL_ONLY");
        require(!active && context != bytes32(0) && amount > 0 && amount <= supply && supply == pool.totalSupply(), "LOSS_INVALID_START");
        uint256 id = ++lossEpoch; active = true;
        sessions[id] = LossSession(context, index, supply, amount, 0, 0, false);
        emit LossStarted(id, context, index, supply, amount);
    }
    function processLoss(address[] calldata users) external nonReentrant {
        require(active && users.length > 0 && users.length <= MAX_LOSS_BATCH, "LOSS_BAD_BATCH");
        LossSession storage s = sessions[lossEpoch];
        require(pool.totalSupply() == s.originalSupply - s.burned, "LOSS_SUPPLY_CHANGED");
        for (uint256 i; i < users.length; ++i) {
            address user = users[i];
            require(user != address(0) && !accountProcessed[lossEpoch][user], "LOSS_ACCOUNT_ALREADY_PROCESSED_OR_ZERO");
            uint256 oldBalance = pool.balanceOf(user);
            require(oldBalance > 0 && oldBalance <= s.originalSupply - s.processedSupply, "LOSS_NO_FROZEN_BALANCE");
            accountProcessed[lossEpoch][user] = true; s.processedSupply += oldBalance;
            uint256 cumulative = Math.mulDiv(s.processedSupply, s.targetBurn, s.originalSupply);
            uint256 amount = cumulative - s.burned; s.burned = cumulative;
            // Even a zero burn checks that the POOL clock is frozen at the common boundary.
            pool.burnLossFromModule(user, amount);
            require(pool.balanceOf(user) == oldBalance - amount, "LOSS_NON_EXACT_BURN");
            emit LossAccountProcessed(lossEpoch, user, oldBalance, amount, s.processedSupply);
        }
        require(pool.totalSupply() == s.originalSupply - s.burned, "LOSS_SUPPLY_CHANGED");
        if (s.processedSupply == s.originalSupply) {
            require(s.burned == s.targetBurn, "LOSS_INCOMPLETE_BURN");
            s.completed = true; active = false; emit LossCompleted(lossEpoch, pool.totalSupply());
        }
    }
}
