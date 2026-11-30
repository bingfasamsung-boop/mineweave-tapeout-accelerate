// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionEmergencyIncome.sol";
interface IEmergencyCustodyRoot is IProductionIncomeCore {
    function emergencyIntegrationReady() external view returns(bool);
    function emergencyPrimaryUnavailable(bytes32 receipt) external view returns(bool);
    function applyEmergencyAllocation(bytes32 receipt,uint256[] calldata ids,uint256[] calldata amounts) external;
}
/// @notice Immutable NON-CUSTODIAL emergency policy. Root keeps every H history, NFT, share,
/// receipt, BEM atom and claim. This stores only bounded typed proposals and original receipt
/// identities. No generic calls, upgrades, source setters, token approvals or rescue power.
contract BscEmergencyIncomeController is ReentrancyGuard {
    IEmergencyCustodyRoot public immutable pool;
    uint256 public constant emergencyDelay=86400;
    uint256 public constant emergencyLifetime=604800;
    uint256 public constant emergencyCashLimit=1000000000;
    address public constant INCOME_PROPOSER=address(bytes20(hex"382e86e61b8c3ad6c32b8eefdf81c5e9819703e6"));
    address public constant INCOME_APPROVER=address(bytes20(hex"16d2869103597df844f3704a32c6600658de1b59"));
    EmergencyIncomeModule.Store private data;
    event UnresolvedIncomeRegistered(bytes32 indexed receipt,address indexed source,bytes32 indexed sourceKey,bytes32 assetContext,bytes32 evidence,uint256 earliestIndex,uint256 latestIndex,uint256 cash);
    event IncomeProposed(uint256 indexed id,bytes32 indexed receipt,bytes32 digest,uint256 expiresAt,uint256[] epochIds,uint256[] amounts);
    event IncomeConfirmed(uint256 indexed id,bytes32 digest,uint256 readyAt);
    event IncomeCancelled(uint256 indexed id,address indexed actor);
    event IncomeResolved(bytes32 indexed receipt,uint256 indexed proposal,bool chainVerified,bytes32 evidence);
    error FixedPoolOnly(); error EmergencySelfOnly();
    constructor(address pool_) { require((block.chainid==56||block.chainid==31337)&&pool_==msg.sender,FixedPoolOnly());pool=IEmergencyCustodyRoot(pool_); }
    modifier onlyPool() { require(msg.sender==address(pool),FixedPoolOnly());_; }
    modifier onlySelf() { require(msg.sender==address(this),EmergencySelfOnly());_; }
    function incomeCustodyAddress() external view returns(address) { return address(pool); }
    function rewardToken() external view returns(address) { return pool.rewardToken(); }
    function reservedCash() external view returns(uint256) { return pool.reservedCash(); }
    function lastEpochEnd() external view returns(uint256) { return pool.lastEpochEnd(); }
    function epochCount() external view returns(uint256) { return pool.epochCount(); }
    function receipts(bytes32 id) external view returns(uint256,uint256,bool) { return pool.receipts(id); }
    function epochs(uint256 id) external view returns(uint256,uint256,uint256,uint256,uint256) { return pool.epochs(id); }
    function moduleEmergencyReady() external view onlySelf returns(bool) { return pool.emergencyIntegrationReady(); }
    function modulePrimaryUnavailable(bytes32 receipt) external view onlySelf returns(bool) { return pool.emergencyPrimaryUnavailable(receipt); }
    function moduleAllocate(bytes32 receipt,uint256[] calldata ids,uint256[] calldata amounts) external onlySelf { pool.applyEmergencyAllocation(receipt,ids,amounts); }
    function register(bytes32 receipt,address source,bytes32 identity,bytes32 asset,uint256 earliest,uint256 latest,bytes32 evidence) external onlyPool nonReentrant { EmergencyIncomeModule.register(data,receipt,source,identity,asset,earliest,latest,evidence); }
    function resolvePrimary(bytes32 receipt,uint256[] calldata ids,uint256[] calldata amounts,bytes32 evidence) external onlyPool nonReentrant { EmergencyIncomeModule.resolvePrimary(data,receipt,ids,amounts,evidence); }
    function proposeIncome(bytes32 receipt,uint256[] calldata ids,uint256[] calldata amounts) external nonReentrant returns(uint256) { return EmergencyIncomeModule.propose(data,receipt,ids,amounts); }
    function confirmIncome(uint256 id,bytes32 digest) external nonReentrant { EmergencyIncomeModule.confirm(data,id,digest); }
    function cancelIncome(uint256 id) external nonReentrant { EmergencyIncomeModule.cancel(data,id); }
    function executeIncome(uint256 id,bytes32 digest) external nonReentrant { EmergencyIncomeModule.execute(data,id,digest); }
    function nextIncomeProposal() external view returns(uint256) { return data.next+1; }
    function unresolvedIncome(bytes32 receipt) external view returns(ProductionEmergencyIncome.UnresolvedIncome memory) { return data.unresolved[receipt]; }
    function sourceIncomeReceipt(bytes32 key) external view returns(bytes32) { return data.sourceReceipts[key]; }
    function incomeProposal(uint256 id) external view returns(bytes32 receipt,bytes32 digest,uint256 expiresAt,uint256 readyAt,bool confirmed,bool closed) { ProductionEmergencyIncome.IncomeProposal storage p=data.proposals[id];return(p.receipt,p.digest,p.expiresAt,p.readyAt,p.confirmed,p.closed); }
    function incomeProposalAllocation(uint256 id) external view returns(uint256[] memory,uint256[] memory) { return(data.proposals[id].epochIds,data.proposals[id].amounts); }
}
