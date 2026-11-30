// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Candidate arithmetic only, not a loan, swap router, price oracle or delivery authorization.
/// @dev The integrator MUST read contractualRepayment from the loan's current committed terms and
/// actualReceivedUsdt from the current swap's exact balance delta, never from an operator assertion.
/// This library does not authorize a sale, discharge a loan or make a failed swap successful.
library P2PSettlementMath {
    // The supported BSC USDT binding has 18 decimals; this is 5 USDT, NOT 5 BEM or 5 atomic units.
    uint256 internal constant MIN_USDT_REFUND = 5e18;

    /// @notice Entire current contractual interest applies even before maturity; no day proration.
    /// A refund at/above the threshold returns ALL surplus, not just the part exceeding 5 USDT.
    /// Below the threshold, or below the debt, all actual proceeds belong to the lender.
    /// Returning an allocation is not itself debt extinguishment; the final lending state machine
    /// must close the debt atomically with successful receipt/accounting, without a residual claim.
    function splitUsdt(uint256 actualReceivedUsdt, uint256 contractualRepayment)
        internal pure returns (uint256 lenderAmount, uint256 borrowerRefund)
    {
        require(contractualRepayment > 0, "ZERO_CONTRACTUAL_REPAYMENT");
        if (actualReceivedUsdt <= contractualRepayment) return (actualReceivedUsdt, 0);
        // Subtract first: repayment + threshold could overflow near uint256's upper bound.
        uint256 surplus = actualReceivedUsdt - contractualRepayment;
        if (surplus < MIN_USDT_REFUND) return (actualReceivedUsdt, 0);
        return (contractualRepayment, surplus);
    }

    /// @notice One original-period renewal adds exactly one original interest amount, no compounding.
    /// @dev The final lending state machine, not this pure helper, must enforce prior lender consent,
    /// at most one renewal and original-due-date + original-duration. Unused future periods are not due.
    function renewedRepayment(uint256 originalPrincipal, uint256 originalRepayment)
        internal pure returns (uint256)
    {
        require(originalPrincipal > 0 && originalRepayment >= originalPrincipal, "BAD_ORIGINAL_DEBT");
        uint256 originalInterest = originalRepayment - originalPrincipal;
        return originalPrincipal + 2 * originalInterest;
    }
}
