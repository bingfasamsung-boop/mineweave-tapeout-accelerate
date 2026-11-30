// SPDX-License-Identifier: GPL-2.0-or-later
pragma solidity ^0.8.26;
import "./XBemCcipBounds.sol";

contract TestUnits {
    uint8 public immutable decimals;
    constructor(uint8 d) { decimals=d; }
}
contract TestSourceRisk {
    address public constant bem=BemLane.TOKEN;
    address public constant usdt=BemLane.CASH;
    uint64 public observed;
    function setTime(uint64 time) external {observed=time;}
    function riskQuote(uint256 amount) external view returns(uint256,uint256,uint64) {
        require(amount==1e8);
        return (9e18,10e18,observed);
    }
}
contract TestRouter {
    uint64 public constant source=BemLane.BSC;
    bytes public payload;
    address public sender;
    function isChainSupported(uint64 d) external pure returns(bool){return d==BemLane.XLAYER;}
    function getFee(uint64 d,BemLane.Outgoing calldata m) external pure returns(uint256) {
        require(d==BemLane.XLAYER && m.feeToken==address(0) && m.tokenAmounts.length==0 && m.data.length==224,"OUTGOING");
        require(keccak256(m.extraArgs)==keccak256(abi.encodeWithSelector(bytes4(0x181dcf10),uint256(150000),true)),"OPTIONS");
        return 7;
    }
    function ccipSend(uint64 d,BemLane.Outgoing calldata m) external payable returns(bytes32) {
        require(msg.value==this.getFee(d,m)); payload=m.data;sender=msg.sender;
        return keccak256(abi.encode(msg.sender,block.number,m.data));
    }
    function deliver(IBemCcipReceive target,BemLane.Incoming calldata m) external {target.ccipReceive(m);}
}
contract TestOFT {
    uint8 public constant decimals=8;
    function peers(uint32 d) external pure returns(bytes32){
        return d==30102?bytes32(uint256(uint160(0xa84B8D3893De6e9922f2B29bE1e1b115845F5E72))):bytes32(0);
    }
    function quoteOFT(IXBemOft.Param calldata p) external pure returns(IXBemOft.Limit memory,IXBemOft.Fee[] memory,IXBemOft.Receipt memory){
        require(p.dstEid==30102 && p.minAmountLD==0);
        return(IXBemOft.Limit(0,25e8),new IXBemOft.Fee[](0),IXBemOft.Receipt(p.amountLD,p.amountLD*995/1000));
    }
}
contract TestOnlyBasis {
    address public constant sourceCash=BemLane.CASH;
    address public constant destinationCash=XLayerAssets.DEBT;
    uint64 public observed;
    uint128 public lower; uint128 public upper; uint256 public cost;
    function set(uint64 time,uint128 lo,uint128 hi,uint256 fee) external {observed=time;lower=lo;upper=hi;cost=fee;}
    function conditions(uint256 raw,uint256 cash) external view returns(uint128,uint128,uint256,uint64){
        require(raw>0 && cash==Math.mulDiv(raw,10e18,1e8,Math.Rounding.Ceil),"TEST_SIZE");
        return(lower,upper,cost,observed);
    }
}
