// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "../contracts/MinerShares.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/// @notice New deployment: existing shares and BEM, unchanged fees, immutable treasury.
/// Failed direct payments remain credits of ORIGINAL recipients, never admin balances.
contract MinerShareExchangeV2 is ReentrancyGuard {
    using SafeERC20 for IERC20;
    MinerShares public immutable shares;
    IERC20 public immutable settlementBem;
    address public immutable treasury;
    uint256 public constant PRIMARY_SELLER_BPS = 100;
    uint256 public constant SECONDARY_SELLER_BPS = 50;
    uint256 public constant SECONDARY_BUYER_BPS = 50;
    uint256 public constant NATIVE_PAYOUT_GAS = 30000;
    uint256 public constant TOKEN_PAYOUT_GAS = 150000;
    uint256 public nextOrder = 1;
    uint256 public nextBid = 1;
    struct Order { address seller; address asset; uint256 series; uint256 remaining; uint96 unitPrice; uint64 deadline; bool cancelled; }
    struct Bid { address buyer; address asset; uint256 series; uint256 remaining; uint96 unitPrice; uint64 deadline; uint256 escrow; bool closed; }
    struct Quote { uint256 gross; uint256 buyerFee; uint256 sellerFee; uint256 payment; uint256 sellerReceives; }
    mapping(uint256 => Order) public orders;
    mapping(uint256 => Bid) public bids;
    mapping(address => mapping(address => uint256)) public credit;
    mapping(address => uint256) public totalLiability;
    event Listed(uint256 indexed order,address indexed seller,uint256 indexed series,address asset,uint256 quantity,uint256 unitPrice,uint64 deadline);
    event Filled(uint256 indexed order,address indexed buyer,uint256 quantity,uint256 gross,uint256 buyerFee,uint256 sellerFee);
    event Cancelled(uint256 indexed order);
    event BidCreated(uint256 indexed bid,address indexed buyer,uint256 indexed series,address asset,uint256 quantity,uint256 unitPrice,uint256 escrow,uint64 deadline);
    event BidAccepted(uint256 indexed bid,address indexed seller,uint256 quantity,uint256 gross,uint256 buyerFee,uint256 sellerFee);
    event BidClosed(uint256 indexed bid,address indexed buyer,uint256 refunded);
    event CreditWithdrawn(address indexed asset,address indexed owner,address indexed recipient,uint256 amount);
    // kind: 0 sale proceeds, 1 sale fees, 2 accepted-bid proceeds, 3 bid fees, 4 unused bid funds.
    event SettlementPayment(uint8 indexed kind,uint256 indexed refId,address indexed recipient,address asset,uint256 amount,bool delivered);
    constructor(address shares_,address bem_,address treasury_) {
        require(shares_.code.length>0&&bem_.code.length>0&&treasury_!=address(0)&&treasury_!=address(this),"INVALID_EXCHANGE_CONFIG");
        shares=MinerShares(shares_);settlementBem=IERC20(bem_);treasury=treasury_;
        require(address(shares.bem())==bem_&&IERC20Metadata(bem_).decimals()==8,"WRONG_SETTLEMENT_BEM");
    }
    function settlementVersion() external pure returns(uint256){return 2;}
    function allowedAsset(address asset) public view returns(bool){return asset==address(0)||asset==address(settlementBem);}
    function tradeable(uint256 id) public view returns(bool){
        if(shares.paused()||shares.rescueController().rescued(id))return false;
        (address collection,uint256 tokenId,uint256 total,,bool redeemed)=shares.seriesInfo(id);
        if(total==0||redeemed)return false;
        try IERC721(collection).ownerOf(tokenId) returns(address owner){return owner==shares.rescueController().custodian(id);}
        catch{return false;}
    }
    function saleQuote(uint256 series,address seller,uint256 quantity,uint96 unitPrice) public view returns(Quote memory q){
        require(quantity>0&&quantity<=shares.MAX_SHARES()&&unitPrice>0,"BAD_QUOTE");
        uint256 primary=shares.primaryRemaining(series,seller);if(primary>quantity)primary=quantity;
        q.gross=uint256(unitPrice)*quantity;
        q.sellerFee=uint256(unitPrice)*primary*PRIMARY_SELLER_BPS/10000+uint256(unitPrice)*(quantity-primary)*SECONDARY_SELLER_BPS/10000;
        q.buyerFee=uint256(unitPrice)*(quantity-primary)*SECONDARY_BUYER_BPS/10000;
        q.payment=q.gross+q.buyerFee;q.sellerReceives=q.gross-q.sellerFee;
    }
    function list(uint256 series,uint256 quantity,address asset,uint96 unitPrice,uint64 deadline) external nonReentrant returns(uint256 id){
        require(tradeable(series)&&allowedAsset(asset)&&quantity>0&&shares.balanceOf(msg.sender,series)>=quantity&&unitPrice>0&&deadline>block.timestamp&&deadline<=block.timestamp+30 days,"BAD_ORDER");
        require(shares.isApprovedForAll(msg.sender,address(this)),"SHARE_APPROVAL_REQUIRED");
        id=nextOrder++;orders[id]=Order(msg.sender,asset,series,quantity,unitPrice,deadline,false);
        emit Listed(id,msg.sender,series,asset,quantity,unitPrice,deadline);
    }
    function orderAvailable(uint256 id) public view returns(uint256){
        Order memory o=orders[id];
        if(o.cancelled||o.deadline<=block.timestamp||!tradeable(o.series)||!shares.isApprovedForAll(o.seller,address(this)))return 0;
        uint256 held=shares.balanceOf(o.seller,o.series);return held<o.remaining?held:o.remaining;
    }
    function quoteOrder(uint256 id,uint256 quantity) external view returns(Quote memory){
        require(quantity>0&&quantity<=orderAvailable(id),"ORDER_UNAVAILABLE");Order memory o=orders[id];return saleQuote(o.series,o.seller,quantity,o.unitPrice);
    }
    function cancel(uint256 id) external nonReentrant{require(orders[id].seller==msg.sender&&!orders[id].cancelled,"SELLER_ONLY");orders[id].cancelled=true;emit Cancelled(id);}
    function fill(uint256 id,uint256 quantity,uint96 expectedPrice,uint256 expectedPayment) external payable nonReentrant{
        Order storage o=orders[id];
        require(o.seller!=msg.sender&&quantity>0&&quantity<=orderAvailable(id)&&o.unitPrice==expectedPrice,"ORDER_CHANGED");
        Quote memory q=saleQuote(o.series,o.seller,quantity,o.unitPrice);require(expectedPayment==q.payment,"QUOTE_CHANGED");
        _take(o.asset,msg.sender,q.payment);o.remaining-=quantity;
        shares.safeTransferFrom(o.seller,msg.sender,o.series,quantity,"");
        _pay(o.asset,o.seller,q.sellerReceives,0,id);
        _pay(o.asset,treasury,q.sellerFee+q.buyerFee,1,id);
        emit Filled(id,msg.sender,quantity,q.gross,q.buyerFee,q.sellerFee);
    }
    function bidFunding(uint256 quantity,uint96 unitPrice) public pure returns(uint256){
        require(quantity>0&&quantity<=20&&unitPrice>0,"BAD_BID_QUOTE");uint256 gross=quantity*uint256(unitPrice);return gross+gross*SECONDARY_BUYER_BPS/10000;
    }
    function createBid(uint256 series,uint256 quantity,address asset,uint96 unitPrice,uint64 deadline) external payable nonReentrant returns(uint256 id){
        (,,uint256 total,,)=shares.seriesInfo(series);
        require(tradeable(series)&&allowedAsset(asset)&&quantity>0&&quantity+shares.balanceOf(msg.sender,series)<=total&&deadline>block.timestamp&&deadline<=block.timestamp+30 days,"BAD_BID");
        uint256 funding=bidFunding(quantity,unitPrice);_take(asset,msg.sender,funding);
        id=nextBid++;bids[id]=Bid(msg.sender,asset,series,quantity,unitPrice,deadline,funding,false);
        emit BidCreated(id,msg.sender,series,asset,quantity,unitPrice,funding,deadline);
    }
    function acceptBid(uint256 id,uint256 quantity,uint96 expectedPrice) external nonReentrant{
        Bid storage b=bids[id];(,,uint256 total,,)=shares.seriesInfo(b.series);
        require(!b.closed&&b.buyer!=msg.sender&&b.deadline>block.timestamp&&tradeable(b.series)&&quantity>0&&quantity<=b.remaining&&b.unitPrice==expectedPrice,"BID_CHANGED");
        require(shares.balanceOf(b.buyer,b.series)+quantity<=total&&shares.balanceOf(msg.sender,b.series)>=quantity,"BID_OR_HOLDING_LIMIT");
        Quote memory q=saleQuote(b.series,msg.sender,quantity,b.unitPrice);require(b.escrow>=q.payment,"BID_ESCROW_LOW");
        b.remaining-=quantity;b.escrow-=q.payment;
        shares.safeTransferFrom(msg.sender,b.buyer,b.series,quantity,"");
        _pay(b.asset,msg.sender,q.sellerReceives,2,id);_pay(b.asset,treasury,q.buyerFee+q.sellerFee,3,id);
        emit BidAccepted(id,msg.sender,quantity,q.gross,q.buyerFee,q.sellerFee);
        if(b.remaining==0)_closeBid(id);
    }
    function cancelBid(uint256 id) external nonReentrant{require(bids[id].buyer==msg.sender&&!bids[id].closed,"BUYER_ONLY");_closeBid(id);}
    function closeExpiredBid(uint256 id) external nonReentrant{require(!bids[id].closed&&bids[id].buyer!=address(0)&&block.timestamp>=bids[id].deadline,"BID_NOT_EXPIRED");_closeBid(id);}
    function _closeBid(uint256 id) internal{
        Bid storage b=bids[id];uint256 amount=b.escrow;b.escrow=0;b.closed=true;
        _pay(b.asset,b.buyer,amount,4,id);emit BidClosed(id,b.buyer,amount);
    }
    function _take(address asset,address payer,uint256 amount) internal{
        require(allowedAsset(asset),"ASSET_NOT_ALLOWED");
        if(asset==address(0))require(msg.value==amount,"EXACT_NATIVE_PAYMENT");
        else{require(msg.value==0,"UNEXPECTED_NATIVE_VALUE");uint256 beforeBalance=settlementBem.balanceOf(address(this));settlementBem.safeTransferFrom(payer,address(this),amount);require(settlementBem.balanceOf(address(this))-beforeBalance==amount,"EXACT_BEM_PAYMENT");}
        totalLiability[asset]+=amount;
    }
    function _pay(address asset,address recipient,uint256 amount,uint8 kind,uint256 refId) internal{
        if(amount==0)return;
        credit[asset][recipient]+=amount;
        bool delivered;
        if(asset==address(0)){(delivered,)=recipient.call{value:amount,gas:NATIVE_PAYOUT_GAS}("");}
        else{try this.deliverToken{gas:TOKEN_PAYOUT_GAS}(recipient,amount){delivered=true;}catch{}}
        if(delivered){credit[asset][recipient]-=amount;totalLiability[asset]-=amount;}
        emit SettlementPayment(kind,refId,recipient,asset,amount,delivered);
    }
    /// @notice Self-call rollback prevents tax/partial/false transfers being paid twice.
    function deliverToken(address recipient,uint256 amount) external{
        require(msg.sender==address(this)&&recipient!=address(0)&&recipient!=address(this),"SELF_ONLY");
        uint256 beforeRecipient=settlementBem.balanceOf(recipient);uint256 beforeOwn=settlementBem.balanceOf(address(this));
        settlementBem.safeTransfer(recipient,amount);
        require(settlementBem.balanceOf(recipient)-beforeRecipient==amount&&beforeOwn-settlementBem.balanceOf(address(this))==amount,"EXACT_BEM_PAYOUT");
    }
    function withdrawCredit(address asset,address recipient) external nonReentrant{
        require(allowedAsset(asset)&&recipient!=address(0)&&recipient!=address(this),"INVALID_WITHDRAWAL");uint256 amount=credit[asset][msg.sender];require(amount>0,"NO_CREDIT");
        credit[asset][msg.sender]=0;totalLiability[asset]-=amount;
        if(asset==address(0)){(bool ok,)=recipient.call{value:amount}("");require(ok,"RECIPIENT_REJECTED");}
        else{uint256 beforeRecipient=settlementBem.balanceOf(recipient);uint256 beforeOwn=settlementBem.balanceOf(address(this));settlementBem.safeTransfer(recipient,amount);require(settlementBem.balanceOf(recipient)-beforeRecipient==amount&&beforeOwn-settlementBem.balanceOf(address(this))==amount,"EXACT_BEM_WITHDRAWAL");}
        emit CreditWithdrawn(asset,msg.sender,recipient,amount);
    }
}
