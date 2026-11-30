// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/ProductionPoolGovernance.sol";
import "hashpool-next/BscEmergencyIncomeController.sol";
/// @notice Fixed noncustodial proposal split frees EIP-170 space without moving asset or
/// income custody out of the pool. Final concrete collector must prove original source cash.
abstract contract ProductionPoolEmergency is ProductionPoolGovernance {
    BscEmergencyIncomeController public immutable emergencyController;
    error FixedEmergencyControllerOnly();
    constructor(address clock_,address inspector_,address reader_) ProductionPoolGovernance(clock_,inspector_,reader_) { emergencyController=new BscEmergencyIncomeController(address(this)); }
    function _primaryEmergencyUnavailable(bytes32 receipt) internal view virtual returns(bool);
    function emergencyIntegrationReady() external view returns(bool) { return controllerPaused&&!lossActive(); }
    function emergencyPrimaryUnavailable(bytes32 receipt) external view returns(bool) { return _primaryEmergencyUnavailable(receipt); }
    function applyEmergencyAllocation(bytes32 receipt,uint256[] calldata ids,uint256[] calldata amounts) external {
        require(msg.sender==address(emergencyController),FixedEmergencyControllerOnly());_allocateRewardCash(receipt,ids,amounts);
    }
    function _registerEmergency(bytes32 receipt,address source,bytes32 identity,bytes32 asset,uint256 earliest,uint256 latest,bytes32 evidence) internal {
        emergencyController.register(receipt,source,identity,asset,earliest,latest,evidence);
    }
    function _resolveEmergencyPrimary(bytes32 receipt,uint256[] memory ids,uint256[] memory amounts,bytes32 evidence) internal { emergencyController.resolvePrimary(receipt,ids,amounts,evidence); }
}
