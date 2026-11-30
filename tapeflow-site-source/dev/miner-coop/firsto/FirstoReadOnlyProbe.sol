// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "./FirstoCampaigns.sol";
/// @notice Constructor used ONLY in eth_call. Never offered by the deployment UI.
/// The RPC discards every simulated purchase, NFT transfer, contract and receipt.
contract FirstoReadOnlyProbe {
    constructor(address[9] memory cfg,FirstoOrderBook.Ask memory ask,FirstoOrderBook.BatchData memory batch,bytes memory signature,bool batchOrder) payable {
        FirstoOrderBook book=new FirstoOrderBook(cfg[0],cfg[1],0x3F58C9cbce933c76158B2A29B0d612c46546Dc43,cfg[2],cfg[3],cfg[4]);
        FirstoCampaigns campaign=new FirstoCampaigns(cfg[5],cfg[6],address(book),cfg[4],cfg[7],cfg[8],0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c,100);
        uint256 until=block.timestamp+1800;if(until>=ask.expiry)until=ask.expiry-1;
        if(batchOrder)campaign.createFirstoBatch{value:0.003 ether}(ask,batch,signature,5,until,false);
        else campaign.createFirsto{value:0.003 ether}(ask,signature,5,until,false);
        uint256 value=campaign.quote(1,5);require(msg.value==value+0.003 ether,"EXACT_PROBE_VALUE");
        campaign.contribute{value:value}(1,5);campaign.fulfill(1);
        (,bytes memory summary)=address(campaign).staticcall(abi.encodeWithSignature("campaigns(uint256)",1));uint256 state;uint256 series;
        assembly {state:=mload(add(summary,352)) series:=mload(add(summary,480))}
        MinerShares shares=MinerShares(cfg[7]);address vault=state==2?shares.rescueController().custodian(series):address(0);
        bytes memory result=abi.encode(state,series,vault,IERC721(ask.collection).ownerOf(ask.tokenId),state==2?shares.balanceOf(address(this),series):0,address(shares),address(shares.factory()),address(shares.rescueController()),book.orderDigest(1));
        assembly {return(add(result,32),mload(result))}
    }
}
