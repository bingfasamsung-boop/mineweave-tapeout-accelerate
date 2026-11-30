// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/FundedHRewards.sol";

interface IProductionIncomeCore {
    function moduleCheckpoint() external returns (uint256);
    function moduleCloseEpoch() external returns (uint256);
    function moduleRecordCash(bytes32 receipt, uint256 amount) external;
    function moduleAllocate(bytes32 receipt, uint256[] calldata ids, uint256[] calldata amounts) external;
    function moduleCreditPrior(bytes32 receipt, address user, uint256 amount) external;
    function rewardToken() external view returns (address);
    function totalSupply() external view returns (uint256);
    function epochCount() external view returns (uint256);
    function lastEpochEnd() external view returns (uint256);
    function lastObservedIndex() external view returns (uint256);
    function reservedCash() external view returns (uint256);
    function receipts(bytes32 receipt) external view returns (uint256 actualCash, uint256 unallocated, bool exists);
    function epochs(uint256 id) external view returns (uint256 start, uint256 end, uint256 weight, uint256 funded, uint256 paid);
}

/// @notice Only fixed linked library code can cause a SELF call. No public/admin allocation right.
/// Libraries retain pool storage/address. No proxy, upgrade setter, configurable call or custody move.
abstract contract ProductionIncomeCore is FundedHRewards {
    error IncomeSelfOnly();
    error BadModuleReceipt();
    error ModuleCashDeficit();
    modifier onlyIncomeSelf() { require(msg.sender == address(this), IncomeSelfOnly()); _; }
    function moduleCheckpoint() external onlyIncomeSelf returns (uint256) { return _checkpointYieldIndex(); }
    function moduleCloseEpoch() external onlyIncomeSelf returns (uint256) { return _closeRewardEpoch(); }
    function moduleRecordCash(bytes32 receipt, uint256 amount) external onlyIncomeSelf {
        require(receipt != bytes32(0) && !receipts[receipt].exists && amount > 0, BadModuleReceipt());
        require(rewardToken.balanceOf(address(this)) >= reservedCash + amount, ModuleCashDeficit());
        receipts[receipt] = Receipt(amount, amount, true); reservedCash += amount; totalReceived += amount;
        emit CashCaptured(receipt, amount);
    }
    function moduleAllocate(bytes32 receipt, uint256[] calldata ids, uint256[] calldata amounts) external onlyIncomeSelf {
        _allocateRewardCash(receipt, ids, amounts);
    }
    function moduleCreditPrior(bytes32 receipt, address user, uint256 amount) external onlyIncomeSelf {
        _creditPreEntryIncome(receipt, user, amount);
    }
}
