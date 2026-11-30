// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "MinerCustody.sol";
interface IOriginLedger { function activeOrigin(bytes32) external view returns(uint256); }
/// @notice Noncustodial native-coin whole-rights market for a configured official voucher.
/// No mocked minting, price changes by admin, failure toggle or arbitrary withdrawals.
/// Campaign's 1% service fee is separate; this acquisition adapter adds NO second fee.
contract NativeRigMarket is IWholeMarket,ReentrancyGuard {
    IERC721 public immutable voucher;
    IMiningSource public immutable mining;
    IOriginLedger public immutable shares;
    struct Listing { address seller; uint96 price; uint64 deadline; uint256 tokenId; bool active; }
    mapping(uint256=>Listing) public listings;
    mapping(address=>uint256) public credit;
    uint256 public totalCredit;
    uint256 public nextListing=1;
    event Listed(uint256 indexed id,address indexed seller,uint256 tokenId,uint96 price,uint64 deadline);
    event Bought(uint256 indexed id,address indexed buyer,address indexed seller,uint256 price);
    event Cancelled(uint256 indexed id);
    event CreditWithdrawn(address indexed owner,address indexed recipient,uint256 amount);
    constructor(address voucher_,address mining_,address shares_){require(voucher_.code.length>0&&mining_.code.length>0&&shares_.code.length>0,"INVALID_RIG_MARKET");voucher=IERC721(voucher_);mining=IMiningSource(mining_);shares=IOriginLedger(shares_);}
    function list(uint256 tokenId,uint96 price,uint64 deadline) external returns(uint256 id){
        require(voucher.ownerOf(tokenId)==msg.sender&&price>0&&deadline>block.timestamp&&deadline<=block.timestamp+30 days&&mining.eligible(address(voucher),tokenId),"RIG_LISTING_INVALID");
        require(shares.activeOrigin(IOriginSource(address(mining)).originKey(address(voucher),tokenId))==0,"OUTSTANDING_SHARES");
        id=nextListing++;listings[id]=Listing(msg.sender,price,deadline,tokenId,true);emit Listed(id,msg.sender,tokenId,price,deadline);
    }
    function cancel(uint256 id) external {require(listings[id].seller==msg.sender,"SELLER_ONLY");listings[id].active=false;emit Cancelled(id);}
    function listingView(uint256 id) public view returns(address seller,address collection,uint256 tokenId,uint96 price,uint16 feeBps,bool valid){
        Listing memory l=listings[id];seller=l.seller;collection=address(voucher);tokenId=l.tokenId;price=l.price;feeBps=0;
        if(!l.active||l.deadline<=block.timestamp)return(seller,collection,tokenId,price,feeBps,false);
        try voucher.ownerOf(tokenId) returns(address owner){valid=owner==seller&&(voucher.getApproved(tokenId)==address(this)||voucher.isApprovedForAll(seller,address(this)))&&mining.eligible(collection,tokenId)&&shares.activeOrigin(IOriginSource(address(mining)).originKey(collection,tokenId))==0;}catch{valid=false;}
    }
    function buy(uint256 id,uint96 expectedPrice) external payable nonReentrant {
        (address seller,,uint256 tokenId,uint96 price,,bool valid)=listingView(id);require(valid&&price==expectedPrice&&msg.value==price,"EXACT_VALID_RIG_OFFER_REQUIRED");
        listings[id].active=false;credit[seller]+=price;totalCredit+=price;voucher.safeTransferFrom(seller,msg.sender,tokenId);emit Bought(id,msg.sender,seller,price);
    }
    function withdrawCredit() external nonReentrant{_withdrawCredit(msg.sender);}
    function withdrawCreditTo(address recipient) external nonReentrant{require(recipient!=address(0),"RECIPIENT_REQUIRED");_withdrawCredit(recipient);}
    function _withdrawCredit(address recipient) internal{uint256 value=credit[msg.sender];require(value>0,"NO_CREDIT");credit[msg.sender]=0;totalCredit-=value;(bool ok,)=recipient.call{value:value}("");require(ok,"NATIVE_PAYOUT_FAILED_CREDIT_RETAINED");emit CreditWithdrawn(msg.sender,recipient,value);}
}
