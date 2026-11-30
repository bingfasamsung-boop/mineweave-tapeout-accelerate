// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";

/// @notice Candidate accounting component, NOT a complete custody pool or deployment-approved release.
/// @dev Integrators MUST prove _yieldIndex() and the earning-period attribution of each allocated receipt.
/// No external receipt allocation, mint, burn, index override, administrator or custody authority exists here.
abstract contract FundedHRewards is ERC20, ReentrancyGuard {
    using SafeERC20 for IERC20;
    uint256 public constant MAX_H_SUPPLY = 1e30;
    uint256 public constant MAX_YIELD_INDEX = 1e44;
    uint256 public constant MAX_CLAIM_EPOCHS = 16;
    uint256 public constant MAX_RECEIPT_ALLOCATIONS = 16;

    IERC20 public immutable rewardToken;
    struct Point { uint256 index; uint256 integral; uint256 balance; }
    mapping(address => Point[]) private histories;
    uint256 public lastObservedIndex;
    uint256 public lastEpochEnd;
    uint256 public epochCount;
    struct Epoch { uint256 start; uint256 end; uint256 weight; uint256 funded; uint256 paid; }
    mapping(uint256 => Epoch) public epochs;
    mapping(uint256 => mapping(address => uint256)) public epochPaid;
    struct Receipt { uint256 actualCash; uint256 unallocated; bool exists; }
    mapping(bytes32 => Receipt) public receipts;
    mapping(address => uint256) public priorIncomeCredit;
    // Includes unallocated receipts, unpaid funded epochs and private pre-entry income; excludes donations.
    uint256 public reservedCash;
    uint256 public totalReceived;
    uint256 public totalPaid;

    event EpochClosed(uint256 indexed epoch, uint256 start, uint256 end, uint256 weight);
    event CashCaptured(bytes32 indexed receipt, uint256 actualCash);
    event EpochFunded(bytes32 indexed receipt, uint256 indexed epoch, uint256 amount, uint256 cumulativeCash);
    event PriorIncomeCredited(bytes32 indexed receipt, address indexed user, uint256 amount);
    event EpochClaimed(uint256 indexed epoch, address indexed user, uint256 amount);
    event RewardsDelivered(address indexed user, address indexed recipient, uint256 amount);

    constructor(address bem_, string memory name_, string memory symbol_) ERC20(name_, symbol_) {
        require(bem_.code.length > 0 && IERC20Metadata(bem_).decimals() == 8, "BAD_REWARD_TOKEN");
        rewardToken = IERC20(bem_);
    }

    // A real adapter must fail closed on unavailable index, paused/changed source, or index regression.
    function _yieldIndex() internal view virtual returns (uint256);
    // A production clock may atomically checkpoint ONLY the official global accumulator.
    // It must not scan/harvest pool assets or accept an operator-supplied index.
    function _checkpointYieldIndex() internal virtual returns (uint256) { return _yieldIndex(); }
    function _ownershipChangeAllowed() internal view virtual returns (bool);
    // Must collect/deliver actual cash. Returning a number is intentionally insufficient.
    function _collectYield(bytes memory context) internal virtual;

    function _observe() private returns (uint256 index) {
        index = _checkpointYieldIndex();
        require(index <= MAX_YIELD_INDEX && index >= lastObservedIndex, "INVALID_YIELD_INDEX");
        lastObservedIndex = index;
    }

    function historyLength(address user) external view returns (uint256) { return histories[user].length; }

    function _integralAt(address user, uint256 index) private view returns (uint256) {
        Point[] storage points = histories[user];
        if (points.length == 0 || index < points[0].index) return 0;
        uint256 low;
        uint256 high = points.length;
        while (low + 1 < high) {
            uint256 mid = low + (high - low) / 2;
            if (points[mid].index <= index) low = mid; else high = mid;
        }
        Point storage point = points[low];
        return point.integral + point.balance * (index - point.index);
    }

    function historicalIntegral(address user, uint256 index) external view returns (uint256) {
        require(index <= lastObservedIndex, "INDEX_NOT_OBSERVED");
        return _integralAt(user, index);
    }

    function _write(address user, uint256 index, uint256 balance) private {
        Point[] storage points = histories[user];
        if (points.length == 0) { points.push(Point(index, 0, balance)); return; }
        Point storage last = points[points.length - 1];
        uint256 integral = last.integral + last.balance * (index - last.index);
        if (index == last.index) { last.integral = integral; last.balance = balance; }
        else points.push(Point(index, integral, balance));
    }

    function transfer(address to, uint256 value) public override nonReentrant returns (bool) { return super.transfer(to, value); }
    function transferFrom(address from, address to, uint256 value) public override nonReentrant returns (bool) { return super.transferFrom(from, to, value); }

    function _update(address from, address to, uint256 value) internal override {
        if (value == 0 || from == to) { super._update(from, to, value); return; }
        require(_ownershipChangeAllowed(), "H_MOVEMENT_PAUSED");
        if (from == address(0)) require(value <= MAX_H_SUPPLY - totalSupply(), "H_SUPPLY_CAP");
        else if (balanceOf(from) < value) revert ERC20InsufficientBalance(from, balanceOf(from), value);
        uint256 index = _observe();
        if (from != address(0)) _write(from, index, balanceOf(from) - value);
        if (to != address(0)) _write(to, index, balanceOf(to) + value);
        if (from == address(0)) _write(address(0), index, totalSupply() + value);
        else if (to == address(0)) _write(address(0), index, totalSupply() - value);
        super._update(from, to, value);
    }

    function _closeRewardEpoch() internal returns (uint256 id) {
        uint256 end = _observe();
        require(end > lastEpochEnd, "NO_NEW_INDEX");
        uint256 weight = _integralAt(address(0), end) - _integralAt(address(0), lastEpochEnd);
        require(weight > 0, "NO_EARNING_WEIGHT");
        id = ++epochCount;
        epochs[id] = Epoch(lastEpochEnd, end, weight, 0, 0);
        emit EpochClosed(id, lastEpochEnd, end, weight);
        lastEpochEnd = end;
    }

    /// @dev Both the pre- and post-collection balance are read here, not supplied by the operator.
    /// Pre-existing unsolicited BEM is not swept into this receipt.
    function _captureRewardCash(bytes32 receiptId, bytes memory context) internal returns (uint256 amount) {
        require(receiptId != bytes32(0) && !receipts[receiptId].exists, "DUPLICATE_OR_EMPTY_RECEIPT");
        uint256 beforeBalance = rewardToken.balanceOf(address(this));
        require(beforeBalance >= reservedCash, "CASH_DEFICIT");
        _collectYield(context);
        uint256 afterBalance = rewardToken.balanceOf(address(this));
        require(afterBalance >= beforeBalance, "NON_POSITIVE_CASH_DELTA");
        amount = afterBalance - beforeBalance;
        receipts[receiptId] = Receipt(amount, amount, true);
        reservedCash += amount;
        totalReceived += amount;
        emit CashCaptured(receiptId, amount);
    }

    /// @dev Value conservation only. Deriving the correct period is a REQUIRED integration proof.
    function _allocateRewardCash(bytes32 receiptId, uint256[] memory ids, uint256[] memory amounts) internal {
        require(ids.length > 0 && ids.length == amounts.length && ids.length <= MAX_RECEIPT_ALLOCATIONS, "BAD_ALLOCATION_BATCH");
        Receipt storage receipt = receipts[receiptId];
        require(receipt.exists, "UNKNOWN_RECEIPT");
        uint256 sum;
        for (uint256 i; i < ids.length; ++i) {
            require(ids[i] > 0 && ids[i] <= epochCount && amounts[i] > 0, "BAD_EPOCH_ALLOCATION");
            for (uint256 j; j < i; ++j) require(ids[j] != ids[i], "DUPLICATE_EPOCH");
            sum += amounts[i];
        }
        require(sum <= receipt.unallocated, "RECEIPT_OVERALLOCATION");
        receipt.unallocated -= sum;
        for (uint256 i; i < ids.length; ++i) {
            epochs[ids[i]].funded += amounts[i];
            emit EpochFunded(receiptId, ids[i], amounts[i], epochs[ids[i]].funded);
        }
    }

    function _creditPreEntryIncome(bytes32 receiptId, address user, uint256 amount) internal {
        Receipt storage receipt = receipts[receiptId];
        require(user != address(0) && user != address(this) && receipt.exists && amount > 0 && amount <= receipt.unallocated, "BAD_PRIVATE_INCOME");
        receipt.unallocated -= amount;
        priorIncomeCredit[user] += amount;
        emit PriorIncomeCredited(receiptId, user, amount);
    }

    function epochWeight(address user, uint256 id) public view returns (uint256) {
        require(id > 0 && id <= epochCount, "UNKNOWN_EPOCH");
        Epoch storage epoch = epochs[id];
        return _integralAt(user, epoch.end) - _integralAt(user, epoch.start);
    }

    function epochClaimable(address user, uint256 id) public view returns (uint256) {
        Epoch storage epoch = epochs[id];
        return Math.mulDiv(epoch.funded, epochWeight(user, id), epoch.weight) - epochPaid[id][user];
    }

    function _deliver(address recipient, uint256 amount) private {
        require(recipient != address(0) && recipient != address(this), "BAD_RECIPIENT");
        uint256 beforePool = rewardToken.balanceOf(address(this));
        require(beforePool >= reservedCash && amount <= reservedCash, "CASH_DEFICIT");
        uint256 beforeUser = rewardToken.balanceOf(recipient);
        reservedCash -= amount;
        totalPaid += amount;
        rewardToken.safeTransfer(recipient, amount);
        require(beforePool - rewardToken.balanceOf(address(this)) == amount && rewardToken.balanceOf(recipient) - beforeUser == amount, "NON_EXACT_REWARD_DELIVERY");
        emit RewardsDelivered(msg.sender, recipient, amount);
    }

    function claimEpochs(uint256[] calldata ids, address recipient) external nonReentrant returns (uint256 amount) {
        require(ids.length > 0 && ids.length <= MAX_CLAIM_EPOCHS, "BAD_CLAIM_BATCH");
        for (uint256 i; i < ids.length; ++i) {
            for (uint256 j; j < i; ++j) require(ids[j] != ids[i], "DUPLICATE_EPOCH");
            uint256 delta = epochClaimable(msg.sender, ids[i]);
            if (delta == 0) continue;
            Epoch storage epoch = epochs[ids[i]];
            epochPaid[ids[i]][msg.sender] += delta;
            epoch.paid += delta;
            require(epoch.paid <= epoch.funded, "EPOCH_CASH_DEFICIT");
            amount += delta;
            emit EpochClaimed(ids[i], msg.sender, delta);
        }
        require(amount > 0, "NO_FUNDED_INCOME");
        _deliver(recipient, amount);
    }

    function claimPreEntryIncome(address recipient) external nonReentrant returns (uint256 amount) {
        amount = priorIncomeCredit[msg.sender];
        require(amount > 0, "NO_PRIVATE_INCOME");
        priorIncomeCredit[msg.sender] = 0;
        _deliver(recipient, amount);
    }
}
