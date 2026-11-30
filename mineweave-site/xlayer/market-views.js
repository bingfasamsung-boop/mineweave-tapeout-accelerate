'use strict';
window.MineWeaveMarketViews={
  "whole": [
    "function nextListing() view returns (uint256)",
    "function listingView(uint256 id) view returns (address seller, address collection, uint256 tokenId, uint96 price, uint16 feeBps, bool valid)"
  ],
  "shares": [
    "function nextOrder() view returns (uint256)",
    "function nextBid() view returns (uint256)",
    "function orders(uint256) view returns (address seller, address asset, uint256 series, uint256 remaining, uint96 unitPrice, uint64 deadline, bool cancelled)",
    "function bids(uint256) view returns (address buyer, address asset, uint256 series, uint256 remaining, uint96 unitPrice, uint64 deadline, uint256 escrow, bool closed)",
    "function orderAvailable(uint256 id) view returns (uint256)"
  ],
  "groups": [
    "function paidIn(uint256,address) view returns (uint256)",
    "function nextCampaign() view returns (uint256)",
    "function campaigns(uint256) view returns (address initiator, address collection, uint256 tokenId, uint256 listing, address seller, uint96 price, uint256 parts, uint256 fee, uint256 deadline, bool listed, uint8 state, uint256 sold, uint256 raised, uint256 reserve, uint256 series, bytes32 reason)",
    "function slotPrice(uint256 id, uint256 slot) view returns (uint256)"
  ],
  "spot": [
    "function readBook(address asset, bool bid, uint256 start, uint256 maximum) view returns (uint256[] ids, (address maker, address asset, bool bid, bool protectedMarket, uint8 status, uint64 expiry, uint256 epoch, uint256 quantity, uint256 filled, uint256 price, uint256 grossPaid, uint256 feePaid, uint256 escrow, uint256 previous, uint256 next)[] rows, uint256 next)",
    "function readTrades(address asset, uint256 start, uint256 maximum) view returns (uint256[] ids, (uint256 bid, uint256 ask, uint256 quantity, uint256 price, uint256 gross, uint256 buyerFee, uint256 sellerFee, uint64 timestamp)[] rows, uint256 next)",
    "function readOwned(address user, uint256 start, uint256 maximum) view returns (uint256[] ids, (address maker, address asset, bool bid, bool protectedMarket, uint8 status, uint64 expiry, uint256 epoch, uint256 quantity, uint256 filled, uint256 price, uint256 grossPaid, uint256 feePaid, uint256 escrow, uint256 previous, uint256 next)[] rows, uint256 next)"
  ],
  "hash": [
    "function minerCount() view returns (uint256)",
    "function miner(uint256 id) view returns ((address collection, uint256 tokenId, uint256 power, address depositor, bool active, bool writtenOff, bool quarantined, uint256 expectedPower))",
    "function shareBridge() view returns (address)",
    "function fundedClaim(address who) view returns (uint256)",
    "function balanceOf(address account) view returns (uint256)"
  ],
  "bridge": [
    "function positionTerms(uint256 id) view returns (uint256 series, uint256 quantity, uint256 unitPower)"
  ],
  "loan": [
    "function collateralNow(uint256 id) view returns(uint256)",
    "function nextLoan() view returns (uint256)",
    "function loan(uint256 id) view returns ((address borrower, address lender, address vault, (address collateralToken, address loanToken, uint256 collateralAmount, uint256 principal, uint256 repayment, uint64 duration, uint64 offerExpiry, uint256 expectedLossEpoch, bool allowRenewal, uint8 deliveryMode, uint16 slippageBps) terms, uint256 repayment, uint64 originalDueAt, uint64 dueAt, uint8 status, bool renewed, bytes32 termsHash))",
    "function nextOffer() view returns (uint256)",
    "function offer(uint256 id) view returns ((address lender, address vault, (address collateralToken, address loanToken, uint256 collateralAmount, uint256 principal, uint256 repayment, uint64 duration, uint64 offerExpiry, uint256 expectedLossEpoch, bool allowRenewal, uint8 deliveryMode, uint16 slippageBps) terms, uint8 status, uint256 loanId, bytes32 termsHash))"
  ],
  "minerLoan": [
    "function nextLoan() view returns (uint256)",
    "function loan(uint256 id) view returns ((address borrower, address lender, address vault, (uint8 kind, address collection, uint256 tokenId, uint256 quantity, bytes32 assetHash, address loanToken, uint256 principal, uint256 repayment, uint64 duration, uint64 offerExpiry, bool allowRenewal) terms, bytes32 termsHash, uint256 repayment, uint64 originalDueAt, uint64 dueAt, uint8 status, bool renewed))",
    "function nextOffer() view returns (uint256)",
    "function offer(uint256 id) view returns ((address lender, address vault, (uint8 kind, address collection, uint256 tokenId, uint256 quantity, bytes32 assetHash, address loanToken, uint256 principal, uint256 repayment, uint64 duration, uint64 offerExpiry, bool allowRenewal) terms, bytes32 termsHash, uint8 status, uint256 loanId))"
  ]
};
