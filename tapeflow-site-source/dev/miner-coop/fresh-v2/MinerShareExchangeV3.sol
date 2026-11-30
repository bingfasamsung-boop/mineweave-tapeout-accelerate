// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "../contracts/MinerCustody.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface ITradableMinerShares is IERC1155 {
    function bem() external view returns(IERC20);
    function MAX_SHARES() external view returns(uint256);
    function paused() external view returns(bool);
    function primaryRemaining(uint256,address) external view returns(uint256);
    function rescueController() external view returns(MinerRescueController);
    function factory() external view returns(VaultFactory);
    function mining() external view returns(IMiningSource);
    function market() external view returns(address);
    function operationInProgress() external view returns(bool);
    function totalSupply(uint256) external view returns(uint256);
    function activeSeries(bytes32) external view returns(uint256);
    function activeOrigin(bytes32) external view returns(uint256);
    function seriesOrigin(uint256) external view returns(bytes32);
    function seriesInfo(uint256) external view returns(address collection,uint256 tokenId,uint256 total,address originator,bool redeemed);
}
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/// @notice Constructor-created market of the fresh ledger. One immutable issuer; no arbitrary token input.
/// Failed direct payments remain credits of ORIGINAL recipients, never admin balances.
contract MinerShareExchangeV3 is ReentrancyGuard {
    using SafeERC20 for IERC20;
    ITradableMinerShares public immutable shares;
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
        require(msg.sender==shares_&&bem_.code.length>0&&treasury_!=address(0)&&treasury_!=address(this),"LEDGER_CONSTRUCTOR_ONLY");
        shares=ITradableMinerShares(shares_);settlementBem=IERC20(bem_);treasury=treasury_;
        require(IERC20Metadata(bem_).decimals()==8,"WRONG_SETTLEMENT_BEM");
    }
    uint256 public constant MAX_OPEN_ORDERS = 32;
    mapping(uint256 => mapping(address => uint256[])) private sellerOrders;
    mapping(uint256 => uint256) private orderPosition;
    function marketVersion() external pure returns(uint256){return 3;}
    function openOrderIds(address seller,uint256 series) external view returns(uint256[] memory){return sellerOrders[series][seller];}
    function hasOpenSellOrders(address seller,uint256 series) external view returns(bool){
        uint256[] storage ids=sellerOrders[series][seller];
        for(uint256 i;i<ids.length;i++){Order storage o=orders[ids[i]];if(!o.cancelled&&o.remaining>0&&o.deadline>block.timestamp)return true;}
        return false;
    }
    function _remove(uint256 id) internal {
        uint256 position=orderPosition[id];if(position==0)return;
        Order storage o=orders[id];uint256[] storage ids=sellerOrders[o.series][o.seller];uint256 last=ids[ids.length-1];
        ids[position-1]=last;orderPosition[last]=position;ids.pop();delete orderPosition[id];
    }
    function _prune(address seller,uint256 series) internal {
        uint256[] storage ids=sellerOrders[series][seller];uint256 i;
        while(i<ids.length){Order storage o=orders[ids[i]];if(o.cancelled||o.remaining==0||o.deadline<=block.timestamp)_remove(ids[i]);else i++;}
    }
    function pruneExpired(address seller,uint256 series) external nonReentrant {_prune(seller,series);}
    function settlementVersion() external pure returns(uint256){return 2;}
    function allowedAsset(address asset) public view returns(bool){return asset==address(0)||asset==address(settlementBem);}
    function tradeable(uint256 id) public view returns(bool){
        // Fail closed even if an external custody read reverts. This exact proof is
        // used by listing, filling, funding bids and accepting bids, not just the UI.
        try this.issuedAndBacked(id) returns(bool valid){return valid;}catch{return false;}
    }
    function issuedAndBacked(uint256 id) external view returns(bool){
        if(id==0||shares.operationInProgress()||shares.market()!=address(this)||address(shares.bem())!=address(settlementBem)||shares.paused())return false;
        MinerRescueController rescue=shares.rescueController();VaultFactory factory=shares.factory();
        if(rescue.rescued(id)||address(rescue.factory())!=address(factory)||factory.ledger()!=address(shares)||factory.controller()!=address(rescue)||factory.bem()!=address(settlementBem)||factory.mining()!=address(shares.mining()))return false;
        (address collection,uint256 tokenId,uint256 total,,bool redeemed)=shares.seriesInfo(id);
        if(collection==address(0)||total==0||total>shares.MAX_SHARES()||redeemed||shares.totalSupply(id)!=total)return false;
        bytes32 origin=shares.seriesOrigin(id);
        if(origin==bytes32(0)||shares.activeOrigin(origin)!=id||shares.activeSeries(keccak256(abi.encode(collection,tokenId)))!=id)return false;
        address vault=rescue.custodian(id);
        if(vault==address(0)||!factory.created(vault))return false;
        MinerVault v=MinerVault(vault);
        return v.ledger()==address(shares)&&v.controller()==address(rescue)&&v.factory()==address(factory)&&address(v.bem())==address(settlementBem)&&address(v.mining())==address(shares.mining())&&address(v.collection())==collection&&v.tokenId()==tokenId&&v.series()==id&&v.received()&&IERC721(collection).ownerOf(tokenId)==vault;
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
        _prune(msg.sender,series);require(sellerOrders[series][msg.sender].length<MAX_OPEN_ORDERS,"OPEN_ORDER_LIMIT");
        id=nextOrder++;orders[id]=Order(msg.sender,asset,series,quantity,unitPrice,deadline,false);
        sellerOrders[series][msg.sender].push(id);orderPosition[id]=sellerOrders[series][msg.sender].length;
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
    function cancel(uint256 id) external nonReentrant{require(orders[id].seller==msg.sender&&!orders[id].cancelled,"SELLER_ONLY");orders[id].cancelled=true;_remove(id);emit Cancelled(id);}
    function _checked(uint256 id,uint256 quantity,uint96 price,uint256 payment) internal view returns(Quote memory q){
        Order storage o=orders[id];require(o.seller!=msg.sender&&quantity>0&&quantity<=orderAvailable(id)&&o.unitPrice==price,"ORDER_CHANGED");
        q=saleQuote(o.series,o.seller,quantity,o.unitPrice);require(q.payment==payment,"QUOTE_CHANGED");
    }
    function _fillPrepaid(uint256 id,uint256 quantity,uint96 price,uint256 payment) internal {
        Quote memory q=_checked(id,quantity,price,payment);Order storage o=orders[id];o.remaining-=quantity;if(o.remaining==0)_remove(id);
        shares.safeTransferFrom(o.seller,msg.sender,o.series,quantity,"");_pay(o.asset,o.seller,q.sellerReceives,0,id);_pay(o.asset,treasury,q.sellerFee+q.buyerFee,1,id);
        emit Filled(id,msg.sender,quantity,q.gross,q.buyerFee,q.sellerFee);
    }
    function fill(uint256 id,uint256 quantity,uint96 expectedPrice,uint256 expectedPayment) external payable nonReentrant {
        Quote memory q=_checked(id,quantity,expectedPrice,expectedPayment);_take(orders[id].asset,msg.sender,q.payment);_fillPrepaid(id,quantity,expectedPrice,expectedPayment);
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
