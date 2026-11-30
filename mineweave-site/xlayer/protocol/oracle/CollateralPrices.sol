// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/utils/math/Math.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

interface ICollateralBounds {
    function bem() external view returns (address);
    function usdt() external view returns (address);
    function bounds(uint256 rawCollateral) external view returns (uint256 low, uint256 high, uint64 observedAt);
}

interface IPriceProxy {
    function aggregator() external view returns (address);
    function decimals() external view returns (uint8);
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
}

library XLayerAssets {
    address internal constant FAB = 0x72F349B1Eee7833B26f8C81a8410775A4e231ed2;
    address internal constant FMM = address(bytes20(hex"5fdcd2c722df3e42702a2de13384fe02c32ceeee"));
    address internal constant XBEM = 0x60e62Efa9405d6873C5deaBD4E6CC91c25363952;
    address internal constant DEBT = 0x779Ded0c9e1022225f8E0630b35a9b54bE713736;
    function check(address asset, address debt) internal view {
        require(block.chainid == 196 && debt == DEBT && (asset == FAB || asset == FMM || asset == XBEM), "PAIR");
        require(IERC20Metadata(asset).decimals() == (asset == FMM ? 18 : 8) && IERC20Metadata(debt).decimals() == 6, "UNITS");
    }
    function fresh(uint256 time) internal view {
        require(time > 0 && time <= block.timestamp && block.timestamp - time <= 300, "STALE_PRICE");
    }
}

/// Two reviewed USD feeds form ONE collateral / USDt0 source. The caller must verify
/// the instruments and the exit haircut and size limit against realizable market depth.
contract XLayerUsdFeedSource is ICollateralBounds {
    address public immutable bem;
    address public constant usdt = XLayerAssets.DEBT;
    IPriceProxy public immutable collateralUsd;
    IPriceProxy public immutable debtUsd;
    address public immutable collateralAggregator;
    address public immutable debtAggregator;
    bytes32 public immutable collateralAggregatorHash;
    bytes32 public immutable debtAggregatorHash;
    uint8 public immutable collateralFeedDecimals;
    uint8 public immutable debtFeedDecimals;
    uint256 public immutable maximumCollateral;
    uint16 public immutable exitHaircutBps;

    constructor(address asset, IPriceProxy collateralFeed, IPriceProxy debtFeed, uint128 maximumRaw, uint16 haircutBps) {
        XLayerAssets.check(asset, usdt);
        require(address(collateralFeed) != address(debtFeed) && maximumRaw != 0 && haircutBps < 10000, "CONFIG");
        bem = asset;
        collateralUsd = collateralFeed; debtUsd = debtFeed;
        collateralAggregator = collateralFeed.aggregator(); debtAggregator = debtFeed.aggregator();
        require(collateralAggregator != debtAggregator && collateralAggregator.code.length != 0 && debtAggregator.code.length != 0, "FEED_BINDING");
        collateralAggregatorHash = collateralAggregator.codehash; debtAggregatorHash = debtAggregator.codehash;
        collateralFeedDecimals = collateralFeed.decimals(); debtFeedDecimals = debtFeed.decimals();
        require(collateralFeedDecimals <= 18 && debtFeedDecimals <= 18, "FEED_DECIMALS");
        maximumCollateral = maximumRaw; exitHaircutBps = haircutBps;
    }

    function _price(IPriceProxy proxy, address aggregator, bytes32 codeHash, uint8 precision) private view returns (uint256, uint64) {
        require(proxy.aggregator() == aggregator && aggregator.codehash == codeHash && proxy.decimals() == precision, "FEED_CHANGED");
        (uint80 round, int256 answer,,uint256 updated, uint80 answeredRound) = proxy.latestRoundData();
        require(round != 0 && answeredRound >= round && answer > 0 && uint256(answer) <= type(uint128).max, "BAD_ROUND");
        XLayerAssets.fresh(updated);
        return (uint256(answer), uint64(updated));
    }
    function bounds(uint256 amount) external view returns (uint256 low, uint256 high, uint64 observedAt) {
        require(amount != 0 && amount <= maximumCollateral, "SIZE");
        (uint256 a, uint64 atA) = _price(collateralUsd, collateralAggregator, collateralAggregatorHash, collateralFeedDecimals);
        (uint256 b, uint64 atB) = _price(debtUsd, debtAggregator, debtAggregatorHash, debtFeedDecimals);
        uint256 numerator = a * 10 ** uint256(debtFeedDecimals);
        uint256 denominator = b * 10 ** (uint256(collateralFeedDecimals) + (bem == XLayerAssets.FMM ? 12 : 2));
        low = Math.mulDiv(Math.mulDiv(amount, numerator, denominator), 10000 - exitHaircutBps, 10000);
        high = Math.mulDiv(amount, numerator, denominator, Math.Rounding.Ceil);
        require(low != 0, "DUST");
        observedAt = atA < atB ? atA : atB;
    }
}

abstract contract XLayerBoundSource {
    ICollateralBounds public immutable primary;
    bytes32 public immutable primaryHash;
    address public immutable bem;
    address public constant usdt = XLayerAssets.DEBT;
    constructor(ICollateralBounds source) {
        bem = source.bem(); XLayerAssets.check(bem, source.usdt());
        primary = source; primaryHash = address(source).codehash;
    }
    function _read(ICollateralBounds source, bytes32 pinned, uint256 amount) internal view returns (uint256 lo, uint256 hi, uint64 at) {
        require(amount > 0 && address(source).codehash == pinned && source.bem() == bem && source.usdt() == usdt, "SOURCE_CHANGED");
        (lo,hi,at) = source.bounds(amount);
        XLayerAssets.fresh(at);
        require(lo > 0 && hi >= lo, "INVALID_RANGE");
    }
}

contract XLayerAdmissionPrice is XLayerBoundSource {
    constructor(ICollateralBounds source) XLayerBoundSource(source) {}
    function quote(uint256 amount) external view returns (uint256 value, uint64 observedAt) {
        (value,,observedAt) = _read(primary, primaryHash, amount);
    }
}

/// Independent upstream economic routes are checked when building the deployment.
/// Both must be available even when used for liquidation rather than loan admission.
contract XLayerRiskPrice is XLayerBoundSource {
    ICollateralBounds public immutable secondary;
    bytes32 public immutable secondaryHash;
    uint16 public immutable maximumDivergenceBps;
    constructor(ICollateralBounds a, ICollateralBounds b, uint16 divergenceBps) XLayerBoundSource(a) {
        require(address(a) != address(b) && b.bem() == bem && b.usdt() == usdt && divergenceBps > 0 && divergenceBps < 10000, "RISK_CONFIG");
        secondary = b; secondaryHash = address(b).codehash; maximumDivergenceBps = divergenceBps;
    }
    function riskQuote(uint256 amount) external view returns (uint256 low, uint256 high, uint64 observedAt) {
        (uint256 loA, uint256 hiA, uint64 atA) = _read(primary, primaryHash, amount);
        (uint256 loB, uint256 hiB, uint64 atB) = _read(secondary, secondaryHash, amount);
        low = Math.min(loA, loB); high = Math.max(hiA, hiB);
        uint256 compare = Math.min(hiA, hiB);
        require(high - compare <= Math.mulDiv(compare, maximumDivergenceBps, 10000), "SOURCES_DISAGREE");
        observedAt = atA < atB ? atA : atB;
    }
}
