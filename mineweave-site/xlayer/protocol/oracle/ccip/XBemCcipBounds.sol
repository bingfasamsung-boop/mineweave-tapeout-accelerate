// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.26;
import "./XBemCcip.sol";

interface IBemExitBasis {
    function sourceCash() external view returns(address);
    function destinationCash() external view returns(address);
    /// Rates are destination micro-USDt0 per WHOLE source BSC-USDT (18 decimals).
    /// Must revert outside demonstrated size. Cost is the maximum exit cost in micro-USDt0,
    /// including both chains, trading slippage/fees, settlement and conversion of the cash.
    function conditions(uint256 rawXBem, uint256 maximumBscCash)
        external view returns(uint128 rateLow, uint128 rateHigh, uint256 cost, uint64 observedAt);
}
interface IXBemOft {
    struct Param {uint32 dstEid;bytes32 to;uint256 amountLD;uint256 minAmountLD;bytes extraOptions;bytes composeMsg;bytes oftCmd;}
    struct Limit {uint256 minAmountLD;uint256 maxAmountLD;}
    struct Fee {int256 feeAmountLD;string description;}
    struct Receipt {uint256 amountSentLD;uint256 amountReceivedLD;}
    function peers(uint32) external view returns(bytes32);
    function quoteOFT(Param calldata) external view returns(Limit memory,Fee[] memory,Receipt memory);
}

/// This requires an independent, reviewed exit-basis implementation. No stable peg,
/// zero-cost exit or usable size is assumed when its implementation is unavailable.
contract XBemCcipBounds is ICollateralBounds {
    address public constant bem = XLayerAssets.XBEM;
    address public constant usdt = XLayerAssets.DEBT;
    address public constant BSC_OFT_ADAPTER = 0xa84B8D3893De6e9922f2B29bE1e1b115845F5E72;
    uint32 public constant BSC_EID = 30102;
    XBemReportReceiver public immutable cache;
    IBemExitBasis public immutable exitBasis;
    bytes32 public immutable basisHash;
    uint128 public immutable maxRawXBem;

    constructor(XBemReportReceiver cache_, bytes32 auditedReceiverHash, IBemExitBasis basis_, bytes32 auditedBasisHash, uint128 amountLimit) {
        XLayerAssets.check(bem,usdt);
        require(address(cache_).code.length > 0 && address(cache_).codehash == auditedReceiverHash && cache_.sender() != address(0), "CACHE");
        require(address(basis_).code.length > 0 && address(basis_).codehash == auditedBasisHash, "BASIS_REQUIRED");
        require(basis_.sourceCash() == BemLane.CASH && basis_.destinationCash() == usdt && amountLimit > 0, "BASIS_PAIR_OR_SIZE");
        cache = cache_; exitBasis = basis_; basisHash = auditedBasisHash; maxRawXBem = amountLimit;
    }
    function bounds(uint256 amount) external view returns(uint256 low,uint256 high,uint64 time) {
        require(amount > 0 && amount <= maxRawXBem && address(exitBasis).codehash == basisHash, "BASIS_OR_SIZE");
        IXBemOft oft = IXBemOft(bem);
        require(oft.peers(BSC_EID) == bytes32(uint256(uint160(BSC_OFT_ADAPTER))), "OFT_PEER");
        IXBemOft.Param memory p = IXBemOft.Param(BSC_EID,bytes32(uint256(1)),amount,0,"","","");
        (IXBemOft.Limit memory limit,,IXBemOft.Receipt memory receipt) = oft.quoteOFT(p);
        require(amount >= limit.minAmountLD && amount <= limit.maxAmountLD && receipt.amountSentLD <= amount &&
                receipt.amountReceivedLD > 0 && receipt.amountReceivedLD <= receipt.amountSentLD, "OFT_CAPACITY");
        (uint128 rawLow,uint128 rawHigh,uint64 sourceTime) = cache.unitRange();
        uint256 cashLow = Math.mulDiv(receipt.amountReceivedLD,rawLow,1e8);
        uint256 cashHigh = Math.mulDiv(amount,rawHigh,1e8,Math.Rounding.Ceil);
        (uint128 rateLow,uint128 rateHigh,uint256 cost,uint64 basisTime) = exitBasis.conditions(amount,cashHigh);
        XLayerAssets.fresh(basisTime);
        require(rateLow > 0 && rateHigh >= rateLow, "BASIS_RANGE");
        low = Math.mulDiv(cashLow,rateLow,1e18);
        require(low > cost, "NO_NET_EXIT");
        low -= cost;
        high = Math.mulDiv(cashHigh,rateHigh,1e18,Math.Rounding.Ceil);
        time = sourceTime < basisTime ? sourceTime : basisTime;
    }
}
