// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";

interface IPooledH is IERC20 {
    function bem() external view returns(address);
    function lossEpoch() external view returns(uint256);
    function paused() external view returns(bool);
}

/// @notice Independent on-chain limit orders. No AMM, transfer tax, owner or fee setter.
/// Sell H remains with maker until fill, so its historical income is not sold by accident.
/// Bids escrow the quote currency. All proceeds/refunds use explicit pull withdrawals.
contract HashrateMarket is ReentrancyGuard {
    using SafeERC20 for IERC20;
    uint256 public constant UNIT = 1e18;
    uint256 public constant SIDE_FEE_BPS = 50;
    uint256 public constant MIN_FILL_GROSS = 200;
    IPooledH public immutable h;
    address public immutable bem;
    address public immutable treasury;
    struct Order {
        address maker;
        address asset; // address(0) is native BNB; otherwise exactly BEM.
        bool bid;
        bool closed;
        uint64 expiry;
        uint256 epoch;
        uint256 quantity;
        uint256 filled;
        uint256 price; // atomic quote currency per 1 H (1e18 H-token units).
        uint256 grossPaid;
        uint256 feePaid; // one side's cumulative fee
        uint256 escrow;
    }
    uint256 public nextOrder = 1;
    mapping(uint256=>Order) public orders;
    mapping(address=>mapping(address=>uint256)) public proceeds;
    mapping(address=>uint256) public totalProceeds;
    mapping(address=>uint256) public totalEscrow;
    event Listed(uint256 indexed id,address indexed maker,address asset,bool bid,uint256 quantity,uint256 price,uint64 expiry,uint256 epoch);
    event Filled(uint256 indexed id,address indexed taker,uint256 quantity,uint256 gross,uint256 buyerFee,uint256 sellerFee);
    event Cancelled(uint256 indexed id,uint256 refund);
    event Withdrawn(address indexed user,address indexed asset,address indexed recipient,uint256 amount);

    constructor(address h_,address treasury_) {
        require(h_.code.length>0&&treasury_!=address(0),"BAD_CONFIGURATION");
        h=IPooledH(h_);bem=IPooledH(h_).bem();treasury=treasury_;
        require(bem.code.length>0,"BAD_BEM");
    }
    function _asset(address asset) private view {require(asset==address(0)||asset==bem,"UNSUPPORTED_ASSET");}
    function _collect(address asset,uint256 amount) private {
        if(asset==address(0)){require(msg.value==amount,"EXACT_BNB_REQUIRED");}
        else {
            require(msg.value==0,"NO_BNB_WITH_BEM");
            uint256 before_=IERC20(asset).balanceOf(address(this));
            IERC20(asset).safeTransferFrom(msg.sender,address(this),amount);
            require(IERC20(asset).balanceOf(address(this))-before_==amount,"NON_EXACT_TOKEN");
        }
    }
    function _credit(address user,address asset,uint256 amount) private {
        proceeds[user][asset]+=amount;totalProceeds[asset]+=amount;
    }
    function list(address asset,bool bid,uint256 quantity,uint256 price,uint64 expiry) external payable nonReentrant returns(uint256 id) {
        _asset(asset);require(!h.paused()&&quantity>0&&price>0&&expiry>block.timestamp&&expiry<=block.timestamp+90 days,"BAD_ORDER");
        uint256 gross=Math.mulDiv(quantity,price,UNIT);
        require(gross>=MIN_FILL_GROSS,"ORDER_TOO_SMALL");
        uint256 escrow;
        if(bid){escrow=gross+Math.mulDiv(gross,SIDE_FEE_BPS,10000);_collect(asset,escrow);totalEscrow[asset]+=escrow;}
        else {require(msg.value==0&&h.balanceOf(msg.sender)>=quantity&&h.allowance(msg.sender,address(this))>=quantity,"H_BALANCE_OR_APPROVAL");}
        id=nextOrder++;uint256 epoch=h.lossEpoch();
        orders[id]=Order(msg.sender,asset,bid,false,expiry,epoch,quantity,0,price,0,0,escrow);
        emit Listed(id,msg.sender,asset,bid,quantity,price,expiry,epoch);
    }
    function quote(uint256 id,uint256 quantity) public view returns(uint256 gross,uint256 sideFee,uint256 buyerPays,uint256 sellerReceives) {
        Order storage o=orders[id];
        require(o.maker!=address(0)&&!o.closed&&quantity>0&&quantity<=o.quantity-o.filled,"ORDER_UNAVAILABLE");
        uint256 cumulative=Math.mulDiv(o.filled+quantity,o.price,UNIT);
        gross=cumulative-o.grossPaid;
        sideFee=Math.mulDiv(cumulative,SIDE_FEE_BPS,10000)-o.feePaid;
        buyerPays=gross+sideFee;sellerReceives=gross-sideFee;
    }
    function fill(uint256 id,uint256 quantity,uint256 expectedPrice,uint256 maxBuyerPays,uint256 minSellerReceives) external payable nonReentrant {
        Order storage o=orders[id];
        require(!h.paused()&&o.epoch==h.lossEpoch()&&o.expiry>=block.timestamp&&o.price==expectedPrice&&o.maker!=msg.sender,"STALE_OR_SELF_ORDER");
        (uint256 gross,uint256 fee,uint256 cost,uint256 net)=quote(id,quantity);
        require(gross>0&&(gross>=MIN_FILL_GROSS||o.filled+quantity==o.quantity),"FILL_TOO_SMALL");
        require(cost<=maxBuyerPays&&net>=minSellerReceives,"SLIPPAGE_BOUND");
        address buyer=o.bid?o.maker:msg.sender;
        address seller=o.bid?msg.sender:o.maker;
        o.filled+=quantity;o.grossPaid+=gross;o.feePaid+=fee;
        if(o.filled==o.quantity)o.closed=true;
        if(o.bid){require(msg.value==0&&o.escrow>=cost,"BID_ESCROW");o.escrow-=cost;totalEscrow[o.asset]-=cost;}
        else {_collect(o.asset,cost);}
        // The H contract checkpoints income atomically before moving these units.
        IERC20(address(h)).safeTransferFrom(seller,buyer,quantity);
        _credit(seller,o.asset,net);_credit(treasury,o.asset,fee*2);
        emit Filled(id,msg.sender,quantity,gross,fee,fee);
    }
    function cancel(uint256 id) external nonReentrant {
        Order storage o=orders[id];
        require(o.maker==msg.sender&&!o.closed,"MAKER_ONLY_OPEN");o.closed=true;
        uint256 refund=o.escrow;o.escrow=0;
        if(refund>0){totalEscrow[o.asset]-=refund;_credit(msg.sender,o.asset,refund);}
        emit Cancelled(id,refund);
    }
    function withdraw(address asset,address payable recipient) external nonReentrant {
        _asset(asset);require(recipient!=address(0)&&recipient!=address(this),"BAD_RECIPIENT");
        uint256 amount=proceeds[msg.sender][asset];require(amount>0,"NO_PROCEEDS");
        proceeds[msg.sender][asset]=0;totalProceeds[asset]-=amount;
        if(asset==address(0)){(bool ok,)=recipient.call{value:amount}("");require(ok,"NATIVE_PAYMENT_REJECTED");}
        else {IERC20(asset).safeTransfer(recipient,amount);}
        emit Withdrawn(msg.sender,asset,recipient,amount);
    }
}
