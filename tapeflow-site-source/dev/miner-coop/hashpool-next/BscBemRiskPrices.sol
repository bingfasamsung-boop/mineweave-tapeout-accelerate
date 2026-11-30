// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.26;
import "hashpool-next/BscBemTwapOracle.sol";

/// @notice Candidate BSC risk pricing. Production economic capacity and confirmation policy NOT accepted.
/// A single low spot cannot authorize delivery: the caller must use the MAXIMUM of BOTH pools'
/// 30-minute TWAP, 5-minute TWAP and spot valuations. Min remains conservative for withdrawals.
/// Two pools are NOT two independent economic sources. A TWAP is not immunity to manipulation.
contract BscBemRiskPrices is BscBemTwapOracle {
    uint32 public constant RECENT_WINDOW = 5 minutes;
    function _historicalValues(IBemV3Pool pool, uint256 amount) private view returns (uint256 slow, uint256 recent, uint256 spot) {
        uint32[] memory times = new uint32[](3); times[0] = WINDOW; times[1] = RECENT_WINDOW;
        (int56[] memory ticks,) = pool.observe(times); require(ticks.length == 3, "RISK_OBSERVATIONS");
        int56 slowDelta; int56 recentDelta;
        unchecked { slowDelta = ticks[2] - ticks[0]; recentDelta = ticks[2] - ticks[1]; }
        int56 slowTick = slowDelta / int56(uint56(WINDOW));
        int56 recentTick = recentDelta / int56(uint56(RECENT_WINDOW));
        if (slowDelta > 0 && slowDelta % int56(uint56(WINDOW)) != 0) slowTick++;
        if (recentDelta > 0 && recentDelta % int56(uint56(RECENT_WINDOW)) != 0) recentTick++;
        require(slowTick >= -887272 && slowTick <= 887272 && recentTick >= -887272 && recentTick <= 887272, "RISK_TICK_RANGE");
        (uint160 sqrt,,,,,,) = pool.slot0();
        slow = _quoteAtSqrt(TickSqrt.at(int24(slowTick)), amount);
        recent = _quoteAtSqrt(TickSqrt.at(int24(recentTick)), amount);
        spot = _quoteAtSqrt(sqrt, amount);
    }
    function riskQuote(uint256 amount) external view returns (uint256 minimumValue, uint256 maximumValue, uint64 observedAt) {
        // Reuse all canonical factory, runtime, freshness, slow TWAP, disagreement and depth checks.
        (minimumValue, observedAt) = this.quote(amount);
        (uint256 a, uint256 b, uint256 c) = _historicalValues(poolA, amount);
        (uint256 d, uint256 e, uint256 f) = _historicalValues(poolB, amount);
        minimumValue = Math.min(minimumValue, Math.min(b, e));
        require(minimumValue > 0, "RISK_ZERO_PRICE");
        maximumValue = Math.max(Math.max(a, b), Math.max(c, Math.max(d, Math.max(e, f))));
    }
}
