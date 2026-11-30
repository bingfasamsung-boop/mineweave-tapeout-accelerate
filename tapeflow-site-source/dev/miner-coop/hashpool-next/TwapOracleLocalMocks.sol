// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.26;
import "hashpool-next/BscBemTwapOracle.sol";

contract TwapPoolForTest {
    address public immutable token0;
    address public immutable token1;
    uint128 public liquidity = 1e18;
    uint160 private sqrt;
    int24 private tick = -263300;
    int56 private meanDelta = int56(-263300) * 1800;
    uint160 private splDelta = uint160((uint256(1800) << 128) / 1e18);
    uint32 private observed;
    uint16 private cardinality = 2;
    bool private unlocked = true;
    bool private broken;
    bool private malformed;
    constructor(address usdt_,address bem_) {
        require(block.chainid==31337,"LOCAL_TEST_CHAIN_ONLY"); token0=usdt_;token1=bem_;sqrt=TickSqrt.at(tick);
    }
    function setPrice(int24 spotTick,int56 meanDelta_) external { tick=spotTick;sqrt=TickSqrt.at(spotTick);meanDelta=meanDelta_; }
    function setHealth(uint128 liquidity_,uint160 delta_,uint32 observed_,uint16 count_,bool unlocked_,bool broken_,bool malformed_) external {
        liquidity=liquidity_;splDelta=delta_;observed=observed_;cardinality=count_;unlocked=unlocked_;broken=broken_;malformed=malformed_;
    }
    function slot0() external view returns(uint160,int24,uint16,uint16,uint16,uint32,bool){return(sqrt,tick,0,cardinality,cardinality,0,unlocked);}
    function observations(uint256) external view returns(uint32,int56,uint160,bool){return(observed==0?uint32(block.timestamp):observed,0,0,true);}
    function observe(uint32[] calldata secondsAgo) external view returns(int56[] memory ticks,uint160[] memory secondsPerLiquidity){
        require(!broken&&secondsAgo.length==2&&secondsAgo[0]==1800&&secondsAgo[1]==0,"TEST_HISTORY_UNAVAILABLE");
        uint256 size=malformed?1:2;ticks=new int56[](size);secondsPerLiquidity=new uint160[](size);
        if(!malformed){ticks[1]=meanDelta;secondsPerLiquidity[1]=splDelta;}
    }
}
contract TwapOracleForTest is BemTwapOracleCore {
    constructor(address bem_,address usdt_,address a_,address b_) BemTwapOracleCore(bem_,usdt_,a_,b_){require(block.chainid==31337,"LOCAL_TEST_CHAIN_ONLY");}
    function sqrtAtTick(int24 tick) external pure returns(uint160){return TickSqrt.at(tick);}
}
