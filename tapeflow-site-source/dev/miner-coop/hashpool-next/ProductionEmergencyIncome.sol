// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionIncomeCore.sol";
import "hashpool-next/EmergencyIncomeModule.sol";
interface IProductionEmergencyBridge is IProductionIncomeCore {
    function incomeCustodyAddress() external view returns(address);
    function emergencyDelay() external view returns(uint256);
    function emergencyLifetime() external view returns(uint256);
    function emergencyCashLimit() external view returns(uint256);
    function moduleEmergencyReady() external view returns(bool);
    function modulePrimaryUnavailable(bytes32 receipt) external view returns(bool);
}
/// @notice Fixed linked emergency policy. Still abstract: genuine source receipt and recovery proof
/// MUST be supplied by final custody. Asset control is not unrestricted income allocation authority.
abstract contract ProductionEmergencyIncome is ProductionIncomeCore {
    address public constant INCOME_PROPOSER = address(bytes20(hex"382e86e61b8c3ad6c32b8eefdf81c5e9819703e6"));
    address public constant INCOME_APPROVER = address(bytes20(hex"16d2869103597df844f3704a32c6600658de1b59"));
    uint256 public immutable emergencyDelay;
    uint256 public immutable emergencyLifetime;
    uint256 public immutable emergencyCashLimit;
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

    EmergencyIncomeModule.Store private emergencyStore;
    event UnresolvedIncomeRegistered(bytes32 indexed receipt, address indexed source, bytes32 indexed sourceKey, bytes32 assetContext, bytes32 evidence, uint256 earliestIndex, uint256 latestIndex, uint256 cash);
    event IncomeProposed(uint256 indexed id, bytes32 indexed receipt, bytes32 digest, uint256 expiresAt, uint256[] epochIds, uint256[] amounts);
    event IncomeConfirmed(uint256 indexed id, bytes32 digest, uint256 readyAt);
    event IncomeCancelled(uint256 indexed id, address indexed actor);
    event IncomeResolved(bytes32 indexed receipt, uint256 indexed proposal, bool chainVerified, bytes32 evidence);


    constructor(uint256 delay_, uint256 lifetime_, uint256 cashLimit_) {
        require(delay_ >= 1 hours && delay_ <= 7 days && lifetime_ >= delay_ + 1 hours && lifetime_ <= 30 days && cashLimit_ > 0, "EMERGENCY_BAD_PARAMETERS");
        emergencyDelay=delay_; emergencyLifetime=lifetime_; emergencyCashLimit=cashLimit_;
    }
    function _emergencyIntegrationReady() internal view virtual returns(bool);
    function _primaryAttributionUnavailable(bytes32 receipt) internal view virtual returns(bool);
    function incomeCustodyAddress() external view returns(address) { return address(this); }
    function moduleEmergencyReady() external view onlyIncomeSelf returns(bool) { return _emergencyIntegrationReady(); }
    function modulePrimaryUnavailable(bytes32 receipt) external view onlyIncomeSelf returns(bool) { return _primaryAttributionUnavailable(receipt); }
    function nextIncomeProposal() external view returns(uint256) { return emergencyStore.next+1; }
    function unresolvedIncome(bytes32 receipt) external view returns(UnresolvedIncome memory) { return emergencyStore.unresolved[receipt]; }
    function sourceIncomeReceipt(bytes32 key) external view returns(bytes32) { return emergencyStore.sourceReceipts[key]; }
    function incomeProposal(uint256 id) external view returns(bytes32 receipt,bytes32 digest,uint256 expiresAt,uint256 readyAt,bool confirmed,bool closed) {
        IncomeProposal storage p=emergencyStore.proposals[id];return(p.receipt,p.digest,p.expiresAt,p.readyAt,p.confirmed,p.closed);
    }
    function incomeProposalAllocation(uint256 id) external view returns(uint256[] memory ids,uint256[] memory amounts) { return(emergencyStore.proposals[id].epochIds,emergencyStore.proposals[id].amounts); }
    function _registerUnresolvedIncome(bytes32 receipt,address source,bytes32 identity,bytes32 asset,uint256 earliest,uint256 latest,bytes32 evidence) internal {
        EmergencyIncomeModule.register(emergencyStore,receipt,source,identity,asset,earliest,latest,evidence);
    }
    function proposeIncome(bytes32 receipt,uint256[] calldata ids,uint256[] calldata amounts) external nonReentrant returns(uint256) { return EmergencyIncomeModule.propose(emergencyStore,receipt,ids,amounts); }
    function confirmIncome(uint256 id,bytes32 digest) external nonReentrant { EmergencyIncomeModule.confirm(emergencyStore,id,digest); }
    function cancelIncome(uint256 id) external nonReentrant { EmergencyIncomeModule.cancel(emergencyStore,id); }
    function executeIncome(uint256 id,bytes32 digest) external nonReentrant { EmergencyIncomeModule.execute(emergencyStore,id,digest); }
    function _resolveIncomeByChainProof(bytes32 receipt,uint256[] memory ids,uint256[] memory amounts,bytes32 evidence) internal { EmergencyIncomeModule.resolvePrimary(emergencyStore,receipt,ids,amounts,evidence); }
}
