// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/P2PSettlementMath.sol";

/// @notice Pure-function test surface ONLY; no assets, mint, swap, collateral or loan state.
contract SettlementMathLocalHarness {
    constructor() { require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); }
    function minimumRefund() external pure returns (uint256) { return 5e18; }
    function split(uint256 actualReceivedUsdt, uint256 contractualRepayment)
        external pure returns (uint256 lenderAmount, uint256 borrowerRefund)
    {
        return P2PSettlementMath.splitUsdt(actualReceivedUsdt, contractualRepayment);
    }
    function afterOneRenewal(uint256 principal, uint256 originalRepayment) external pure returns (uint256) {
        return P2PSettlementMath.renewedRepayment(principal, originalRepayment);
    }
    function splitBatch(uint256[] calldata received, uint256[] calldata repayment)
        external pure returns (uint256[] memory lender, uint256[] memory borrower)
    {
        require(received.length == repayment.length && received.length <= 32, "BOUNDED_MATCHED_INPUTS");
        lender = new uint256[](received.length); borrower = new uint256[](received.length);
        for (uint256 i; i < received.length; ++i) (lender[i], borrower[i]) = P2PSettlementMath.splitUsdt(received[i], repayment[i]);
    }
}
