// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.26;
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";
import "hashpool-next/TickSqrt.sol";

interface IBemV3Pool {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function factory() external view returns (address);
    function fee() external view returns (uint24);
    function liquidity() external view returns (uint128);
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint32, bool);
    function observations(uint256) external view returns (uint32, int56, uint160, bool);
    function observe(uint32[] calldata) external view returns (int56[] memory, uint160[] memory);
}
interface IBemV3Factory { function getPool(address,address,uint24) external view returns (address); }

/// @notice Candidate pricing component; not a promise of liquidation proceeds, solvency or peg stability.
/// No owner, manual price, backend signature, fallback spot-only route or mutable source exists.
abstract contract BemTwapOracleCore {
    uint32 public constant WINDOW = 30 minutes;
    uint32 public constant ACTIVITY_MAX_AGE = 5 minutes;
    uint256 public constant MAX_DEVIATION_BPS = 1000;
    uint256 public constant MIN_USDT_DEPTH = 1000e18;
    uint256 private constant Q96 = 1 << 96;
    address public immutable bem;
    address public immutable usdt;
    IBemV3Pool public immutable poolA;
    IBemV3Pool public immutable poolB;
    bytes32 public immutable hashA;
    bytes32 public immutable hashB;

    constructor(address bem_, address usdt_, address a_, address b_) {
        require(bem_.code.length > 0 && usdt_.code.length > 0 && a_.code.length > 0 && b_.code.length > 0 && a_ != b_, "ORACLE_BINDINGS");
        require(IERC20Metadata(bem_).decimals() == 8 && IERC20Metadata(usdt_).decimals() == 18, "ORACLE_DECIMALS");
        bem = bem_; usdt = usdt_; poolA = IBemV3Pool(a_); poolB = IBemV3Pool(b_);
        hashA = a_.codehash; hashB = b_.codehash;
        _pair(poolA); _pair(poolB);
    }
    function _pair(IBemV3Pool pool) private view {
        require(pool.token0() == usdt && pool.token1() == bem, "USDT_BEM_PAIR_REQUIRED");
    }
    // Same quote orientation as Uniswap v3-periphery OracleLibrary: BEM token1 -> USDT token0.
    function _quoteAtSqrt(uint160 sqrt, uint256 amount) internal pure returns (uint256) {
        require(sqrt > 0, "ZERO_SQRT_PRICE");
        if (sqrt <= type(uint128).max) return Math.mulDiv(1 << 192, amount, uint256(sqrt) * sqrt);
        uint256 ratioX128 = Math.mulDiv(sqrt, sqrt, 1 << 64);
        return Math.mulDiv(1 << 128, amount, ratioX128);
    }
    function _near(uint256 a, uint256 b) private pure {
        uint256 low = Math.min(a,b); require(low > 0, "ZERO_BEM_PRICE");
        require(Math.mulDiv(a > b ? a - b : b - a, 10000, low) <= MAX_DEVIATION_BPS, "PRICE_DISAGREEMENT");
    }
    function _read(IBemV3Pool pool, bytes32 expectedHash) private view returns (uint256 average, uint256 spot, uint64 asOf) {
        require(address(pool).codehash == expectedHash, "POOL_RUNTIME_CHANGED");
        (uint160 sqrt, , uint16 index, uint16 cardinality, , , bool unlocked) = pool.slot0();
        require(unlocked && cardinality >= 2, "POOL_NOT_READY");
        (uint32 observed,,,bool initialized) = pool.observations(index);
        uint32 age;
        unchecked { age = uint32(block.timestamp) - observed; }
        require(initialized && age <= ACTIVITY_MAX_AGE, "POOL_ACTIVITY_STALE");
        uint32[] memory secondsAgos = new uint32[](2); secondsAgos[0] = WINDOW;
        (int56[] memory ticks, uint160[] memory spl) = pool.observe(secondsAgos);
        require(ticks.length == 2 && spl.length == 2, "BAD_OBSERVATIONS");
        int56 delta; uint160 liquidityDelta;
        // These cumulative fields are explicitly wrapping counters in the underlying V3 protocol.
        unchecked { delta = ticks[1] - ticks[0]; liquidityDelta = spl[1] - spl[0]; }
        require(liquidityDelta > 0, "BAD_LIQUIDITY_HISTORY");
        int56 mean = delta / int56(uint56(WINDOW));
        // This is the INVERSE (token1 -> token0) quote. Round the mean tick UP so
        // fractional ticks cannot round the collateral's USDT value upward.
        if (delta > 0 && delta % int56(uint56(WINDOW)) != 0) mean++;
        require(mean >= -887272 && mean <= 887272, "BAD_MEAN_TICK");
        uint160 meanSqrt = TickSqrt.at(int24(mean));
        // OracleLibrary harmonic-liquidity calculation, using a checked wide intermediate.
        uint256 harmonic = (uint192(WINDOW) * type(uint160).max) / (uint192(liquidityDelta) << 32);
        uint256 liq = Math.min(harmonic, pool.liquidity());
        // Virtual active liquidity is NOT cash. Require actual USDT balance as an additional floor.
        uint256 virtualUsdt = Math.mulDiv(liq, Q96, meanSqrt);
        require(virtualUsdt >= MIN_USDT_DEPTH && IERC20(usdt).balanceOf(address(pool)) >= MIN_USDT_DEPTH, "INSUFFICIENT_POOL_DEPTH");
        average = _quoteAtSqrt(meanSqrt, 1e8); spot = _quoteAtSqrt(sqrt, 1e8); _near(average, spot);
        asOf = uint64(block.timestamp - age);
    }
    function quote(uint256 amount) external view returns (uint256 value, uint64 observedAt) {
        require(amount > 0 && amount <= type(uint128).max, "BAD_BEM_AMOUNT");
        (uint256 averageA, uint256 spotA, uint64 atA) = _read(poolA, hashA);
        (uint256 averageB, uint256 spotB, uint64 atB) = _read(poolB, hashB);
        _near(averageA, averageB);
        uint256 conservative = Math.min(Math.min(averageA,averageB), Math.min(spotA,spotB));
        value = Math.mulDiv(amount, conservative, 1e8); require(value > 0, "ZERO_COLLATERAL_VALUE");
        observedAt = atA < atB ? atA : atB;
    }
}

contract BscBemTwapOracle is BemTwapOracleCore {
    address public constant FACTORY = 0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865;
    address public constant BEM = 0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a;
    address public constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address public constant POOL_A = 0x2f5ec19ab0583D3FCd9bcbcD9AB416d2858EeA38;
    address public constant POOL_B = 0x3098D7A051045000d68eC0360753A40C8cABEa31;
    constructor() BemTwapOracleCore(BEM,USDT,POOL_A,POOL_B) {
        require(block.chainid == 56 || block.chainid == 31337, "BSC_OR_LOCAL_FORK_ONLY");
        require(IBemV3Factory(FACTORY).getPool(BEM,USDT,100) == POOL_A && IBemV3Factory(FACTORY).getPool(BEM,USDT,10000) == POOL_B, "NON_CANONICAL_POOLS");
        require(poolA.factory() == FACTORY && poolB.factory() == FACTORY && poolA.fee() == 100 && poolB.fee() == 10000, "POOL_SOURCE_MISMATCH");
    }
}
