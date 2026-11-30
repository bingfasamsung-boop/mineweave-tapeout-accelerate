// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "atomic/AtomicCampaignBase.sol";
import "./XLayerFirstoOrderBook.sol";

contract XLayerFirstoCampaigns is AtomicCampaignBase {
    constructor(address platform_,address treasury_,address book_,address mining_,address shares_,address factory_,address wrapped_)
        AtomicCampaignBase(platform_,treasury_,book_,mining_,shares_,factory_,wrapped_,100) {
        require(block.chainid == 196 && address(XLayerFirstoOrderBook(book_).mining()) == mining_,"FIRSTO_BINDING");
    }
    function createFirstoAndContribute(XLayerFirstoOrderBook.Ask calldata a,bytes calldata sig,uint256 parts,uint256 until,bool listed,uint256 initialUnits,uint256 reserve,uint256 target) external payable nonReentrant returns (uint256) {
        uint256 listing=XLayerFirstoOrderBook(address(market)).register(a,sig);
        return _createAndContribute(listing,parts,until,listed,initialUnits,reserve,target);
    }
    function createFirstoBatchAndContribute(XLayerFirstoOrderBook.Ask calldata a,XLayerFirstoOrderBook.BatchData calldata b,bytes calldata sig,address venue,uint256 parts,uint256 until,bool listed,uint256 initialUnits,uint256 reserve,uint256 target) external payable nonReentrant returns (uint256) {
        uint256 listing=XLayerFirstoOrderBook(address(market)).registerBatch(a,b,sig,venue);
        return _createAndContribute(listing,parts,until,listed,initialUnits,reserve,target);
    }
    function _principal(uint256 listing,uint256 until,uint256) internal view override returns (uint256) {
        require(until <= XLayerFirstoOrderBook(address(market)).deadline(listing),"FIRSTO_EXPIRY");
        return XLayerFirstoOrderBook(address(market)).principal(listing);
    }
}
