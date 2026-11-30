// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "./AtomicCampaignBase.sol";

/// @notice New original-market crowdfunding entry; existing ledger/factory bindings are untouched.
contract AtomicMinerCampaigns is AtomicCampaignBase {
    constructor(address platform_,address treasury_,address market_,address mining_,address shares_,address factory_,address wrapped_,uint256 feeBps_)
        AtomicCampaignBase(platform_,treasury_,market_,mining_,shares_,factory_,wrapped_,feeBps_) {}
}
