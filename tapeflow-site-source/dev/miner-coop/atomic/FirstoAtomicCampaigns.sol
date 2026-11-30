// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "./AtomicCampaignBase.sol";
import "../firsto/FirstoOrderBook.sol";

/// @notice Reuses the registered Firsto order book, issuer, vault factory, and emergency controller.
contract FirstoAtomicCampaigns is AtomicCampaignBase {
    event FirstoCampaignCreated(uint256 indexed id,bytes32 indexed askHash,uint256 minerPrice,uint256 firstoFee,uint256 platformFee);
    constructor(address platform_,address treasury_,address market_,address mining_,address shares_,address factory_,address wrapped_,uint256 feeBps_)
        AtomicCampaignBase(platform_,treasury_,market_,mining_,shares_,factory_,wrapped_,feeBps_) {
        require(address(FirstoOrderBook(market_).mining())==mining_,"EXISTING_SOURCE_BINDING_REQUIRED");
    }
    function createFirstoAndContribute(FirstoOrderBook.Ask calldata ask,bytes calldata signature,uint256 parts,uint256 deadline,bool listed,uint256 initialUnits,uint256 refundReserve,uint256 expectedTarget) external payable nonReentrant returns(uint256 id) {
        uint256 listing=FirstoOrderBook(address(market)).register(ask,signature);
        return _createAndContribute(listing,parts,deadline,listed,initialUnits,refundReserve,expectedTarget);
    }
    function createFirstoBatchAndContribute(FirstoOrderBook.Ask calldata ask,FirstoOrderBook.BatchData calldata batch,bytes calldata signature,uint256 parts,uint256 deadline,bool listed,uint256 initialUnits,uint256 refundReserve,uint256 expectedTarget) external payable nonReentrant returns(uint256 id) {
        uint256 listing=FirstoOrderBook(address(market)).registerBatch(ask,batch,signature);
        return _createAndContribute(listing,parts,deadline,listed,initialUnits,refundReserve,expectedTarget);
    }
    function _principal(uint256 listing,uint256 deadline,uint256) internal view override returns(uint256) {
        require(deadline<=FirstoOrderBook(address(market)).deadline(listing),"FIRSTO_EXPIRY_BEFORE_CAMPAIGN");
        return FirstoOrderBook(address(market)).principal(listing);
    }
    function _sourceCreated(uint256 id,uint256 listing,uint256 principal,uint256 price,uint256 fee) internal override {
        emit FirstoCampaignCreated(id,FirstoOrderBook(address(market)).orderDigest(listing),principal,price-principal,fee);
    }
}
