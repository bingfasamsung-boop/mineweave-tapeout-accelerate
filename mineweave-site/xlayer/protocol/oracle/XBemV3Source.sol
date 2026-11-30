// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.26;

import "./CollateralPrices.sol";
import "hashpool-next/TickSqrt.sol";

interface IV3ValuationPool {
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool);
    function liquidity() external view returns (uint128);
    function observations(uint256) external view returns (uint32, int56, uint160, bool);
    function observe(uint32[] calldata) external view returns (int56[] memory, uint160[] memory);
    function token0() external view returns (address);
    function token1() external view returns (address);
    function fee() external view returns (uint24);
    function tickSpacing() external view returns (int24);
}
interface IXLayerV3Factory {
    function getPool(address, address, uint24) external view returns (address);
}

/// One independent market input, not the second source required for lending.
/// Price and capacity are checked at the requested size. If a sale would leave
/// the verified tick interval, no extrapolation across unknown liquidity is made.
contract XBemV3Source is ICollateralBounds {
    address public constant bem = XLayerAssets.XBEM;
    address public constant usdt = XLayerAssets.DEBT;
    address public constant WOKB = 0xe538905cf8410324e03A5A23C1c177a474D59b2b;
    IXLayerV3Factory public constant factory = IXLayerV3Factory(0x4B2ab38DBF28D31D467aA8993f6c2585981D6804);
    IV3ValuationPool public immutable collateralPool;
    IV3ValuationPool public immutable settlementPool;
    bytes32 public immutable collateralPoolHash;
    bytes32 public immutable settlementPoolHash;
    uint256 private constant Q96 = 1 << 96;
    uint32 public constant WINDOW = 1 hours;
    uint32 public constant RECENT = 5 minutes;
    struct Window { int56 slowDelta; int56 recentDelta; uint128 harmonic; uint64 observedAt; }
    Window public firstWindow;
    Window public secondWindow;

    constructor() {
        XLayerAssets.check(bem, usdt);
        collateralPool = IV3ValuationPool(factory.getPool(bem, WOKB, 10000));
        settlementPool = IV3ValuationPool(factory.getPool(WOKB, usdt, 500));
        require(collateralPool.token0() == bem && collateralPool.token1() == WOKB && collateralPool.fee() == 10000, "COLLATERAL_ROUTE");
        require(settlementPool.token0() == usdt && settlementPool.token1() == WOKB && settlementPool.fee() == 500, "SETTLEMENT_ROUTE");
        collateralPoolHash = address(collateralPool).codehash;
        settlementPoolHash = address(settlementPool).codehash;
    }

    function _value(uint160 sqrt, uint256 amount, bool forward, bool upper) private pure returns (uint256) {
        Math.Rounding rounding = upper ? Math.Rounding.Ceil : Math.Rounding.Floor;
        if (sqrt <= type(uint128).max) {
            uint256 ratio = uint256(sqrt) * sqrt;
            return forward ? Math.mulDiv(amount, ratio, 1 << 192, rounding) : Math.mulDiv(amount, 1 << 192, ratio, rounding);
        }
        uint256 reduced = Math.mulDiv(uint256(sqrt), sqrt, 1 << 64, forward == upper ? Math.Rounding.Ceil : Math.Rounding.Floor);
        return forward ? Math.mulDiv(amount, reduced, 1 << 128, rounding) : Math.mulDiv(amount, 1 << 128, reduced, rounding);
    }

    function _twap(int56 delta, uint32 period, uint256 amount, bool forward, bool upper) private pure returns (uint256) {
        int56 divisor = int56(uint56(period));
        int56 tick = delta / divisor;
        bool roundUp = forward == upper;
        if (delta % divisor != 0) {
            if (roundUp && delta > 0) ++tick;
            if (!roundUp && delta < 0) --tick;
        }
        require(tick >= -887272 && tick <= 887272, "TICK");
        uint160 sqrt = TickSqrt.at(int24(tick));
        return _value(roundUp ? sqrt : sqrt - 1, amount, forward, upper);
    }

    function _exit(uint160 sqrt, int24 tick, int24 spacing, uint256 liq, uint256 net, bool forward) private pure returns (uint256) {
        require(liq != 0 && net != 0 && spacing > 0, "NO_DEPTH");
        int24 compressed = tick / spacing;
        if (tick < 0 && tick % spacing != 0) --compressed;
        int24 boundary = (forward ? compressed : compressed + 1) * spacing;
        uint160 end = TickSqrt.at(boundary);
        uint256 lq = liq << 96;
        if (forward) {
            // Same rounding direction as v3 exact-input sqrt math. Using the
            // smaller historical/current liquidity is conservative for the sale.
            uint256 next = Math.ceilDiv(lq, lq / sqrt + net);
            require(next >= end && next < sqrt, "OUTSIDE_DEPTH");
            return Math.mulDiv(liq, sqrt - next, Q96);
        }
        uint256 nextUp = uint256(sqrt) + Math.mulDiv(net, Q96, liq);
        require(nextUp <= end && nextUp > sqrt, "OUTSIDE_DEPTH");
        return Math.mulDiv(lq, nextUp - sqrt, nextUp) / sqrt;
    }

    function _observationTime(IV3ValuationPool pool, uint16 index) private view returns (uint64) {
        (uint32 last,,,bool initialized) = pool.observations(index);
        uint32 age;
        unchecked { age = uint32(block.timestamp) - last; }
        require(initialized && age <= RECENT, "STALE_POOL");
        return uint64(block.timestamp - age);
    }
    function _history(IV3ValuationPool pool) private view returns (Window memory w) {
        (,, uint16 index, uint16 cardinality,,, bool unlocked) = pool.slot0();
        require(unlocked && cardinality >= 2, "POOL_UNREADY");
        w.observedAt = _observationTime(pool,index);
        uint32[] memory windows = new uint32[](3);
        windows[0] = WINDOW; windows[1] = RECENT;
        (int56[] memory ticks, uint160[] memory spl) = pool.observe(windows);
        uint160 change;
        unchecked { change = spl[2] - spl[0]; }
        require(change > 0, "NO_HISTORY");
        uint256 harmonic = (uint256(WINDOW) * type(uint160).max) / (uint256(change) << 32);
        require(harmonic > 0 && harmonic <= type(uint128).max, "BAD_LIQUIDITY");
        w.harmonic = uint128(harmonic);
        unchecked { w.slowDelta = ticks[2]-ticks[0]; w.recentDelta = ticks[2]-ticks[1]; }
    }
    /// Reads both native cumulative-price histories. A caller provides no prices,
    /// source addresses or timestamps. Both windows update together or revert.
    function checkpoint() external {
        require(address(collateralPool).codehash == collateralPoolHash && address(settlementPool).codehash == settlementPoolHash, "POOL_CHANGED");
        firstWindow = _history(collateralPool);
        secondWindow = _history(settlementPool);
    }
    function _leg(IV3ValuationPool pool, Window memory w, uint256 amountLow, uint256 amountHigh, bool forward) private view returns (uint256 low, uint256 high, uint64 at) {
        XLayerAssets.fresh(w.observedAt);
        (uint160 sqrt, int24 tick, uint16 index, uint16 cardinality,,, bool unlocked) = pool.slot0();
        require(unlocked && cardinality >= 2, "POOL_UNREADY");
        uint64 current = _observationTime(pool,index);
        at = current < w.observedAt ? current : w.observedAt;
        uint256 net = Math.mulDiv(amountLow, 1000000 - pool.fee(), 1000000);
        low = _exit(sqrt, tick, pool.tickSpacing(), Math.min(pool.liquidity(), w.harmonic), net, forward);
        low = Math.min(low, _twap(w.slowDelta, WINDOW, net, forward, false));
        low = Math.min(low, _twap(w.recentDelta, RECENT, net, forward, false));
        require(low > 0 && IERC20(forward ? pool.token1() : pool.token0()).balanceOf(address(pool)) >= low, "EXIT_LIQUIDITY");
        high = Math.max(_value(sqrt, amountHigh, forward, true), _twap(w.slowDelta, WINDOW, amountHigh, forward, true));
        high = Math.max(high, _twap(w.recentDelta, RECENT, amountHigh, forward, true));
    }

    function bounds(uint256 amount) external view returns (uint256 low, uint256 high, uint64 at) {
        require(amount > 0 && amount <= type(uint128).max, "SIZE");
        require(address(collateralPool).codehash == collateralPoolHash && address(settlementPool).codehash == settlementPoolHash, "POOL_CHANGED");
        (uint256 midLow, uint256 midHigh, uint64 first) = _leg(collateralPool, firstWindow, amount, amount, true);
        (low, high, at) = _leg(settlementPool, secondWindow, midLow, midHigh, false);
        if (first < at) at = first;
    }
}
