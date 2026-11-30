// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";

interface ISpotH is IERC20Metadata {
    function bem() external view returns (address);
    function paused() external view returns (bool);
    function lossEpoch() external view returns (uint256);
}

/// @notice Independent, immutable, price/time-priority order book for the EXISTING H.
/// Sellers retain H and its income until actual transfer. Bids escrow only their
/// finite quote budget. Any caller may match only already-authorized crossed orders.
/// No administrator, upgrade, source setter, arbitrary call, mint or rescue authority.
contract HSpotMarket is ReentrancyGuard {
    using SafeERC20 for IERC20;
    uint256 public constant UNIT = 1e18;
    uint256 public constant SIDE_FEE_BPS = 50;
    uint256 public constant MIN_GROSS = 200;
    uint256 public constant MAX_H = 1e30;
    uint256 public constant MAX_MATCHES = 8;
    uint256 public constant MAX_PRUNES = 16;
    uint256 public constant MAX_INSERT_STEPS = 64;
    uint256 public constant MAX_READ = 64;
    ISpotH public immutable h;
    address public immutable bem;
    address public immutable treasury;

    enum Status { Missing, Open, Filled, Cancelled, Expired, StaleEpoch, UnavailableH, Dust, SelfTradePrevented }
    struct Order {
        address maker;
        address asset;
        bool bid;
        bool protectedMarket;
        Status status;
        uint64 expiry;
        uint256 epoch;
        uint256 quantity;
        uint256 filled;
        uint256 price;
        uint256 grossPaid;
        uint256 feePaid;
        uint256 escrow;
        uint256 previous;
        uint256 next;
    }
    struct Book { uint256 head; uint256 tail; uint256 count; }
    struct Trade {
        uint256 bid;
        uint256 ask;
        uint256 quantity;
        uint256 price;
        uint256 gross;
        uint256 buyerFee;
        uint256 sellerFee;
        uint64 timestamp;
    }
    uint256 public nextOrder = 1;
    mapping(uint256 => Order) public orders;
    mapping(address => mapping(bool => Book)) public books;
    mapping(address => uint256) public reservedH;
    mapping(address => uint256) public totalEscrow;
    mapping(address => mapping(address => uint256)) public credits;
    mapping(address => uint256) public totalCredits;
    mapping(address => uint256) public tradeCount;
    mapping(address => mapping(uint256 => Trade)) public trades;
    mapping(address => uint256[]) private owned;

    event Placed(uint256 indexed id, address indexed maker, address indexed asset, bool bid, bool protectedMarket, uint256 quantity, uint256 price, uint64 expiry, uint256 epoch);
    event Traded(address indexed asset, uint256 indexed sequence, uint256 indexed bid, uint256 ask, uint256 quantity, uint256 price, uint256 gross, uint256 buyerFee, uint256 sellerFee);
    event Closed(uint256 indexed id, Status status, uint256 unfilled, uint256 refund);
    event Paid(address indexed asset, address indexed recipient, uint256 amount);
    event CreditRecorded(address indexed user, address indexed asset, uint256 amount);
    event CreditWithdrawn(address indexed user, address indexed asset, address indexed recipient, uint256 amount);

    error BadAsset(); error BadOrder(); error StaleEpoch(); error PoolPaused();
    error BadHint(); error HintTooFar(); error BadBound(); error MakerOnly();
    error InsufficientH(); error ExactPayment(); error InternalOnly(); error NoCredit();

    constructor(address h_, address treasury_) {
        require(h_.code.length > 0 && treasury_ != address(0), "BAD_CONFIGURATION");
        h = ISpotH(h_); bem = ISpotH(h_).bem(); treasury = treasury_;
        require(ISpotH(h_).decimals() == 18 && bem.code.length > 0 && IERC20Metadata(bem).decimals() == 8, "TOKEN_DECIMALS");
    }
    function _asset(address asset) private view { if (asset != address(0) && asset != bem) revert BadAsset(); }
    function _live(uint256 epoch) private view {
        if (h.paused()) revert PoolPaused();
        if (h.lossEpoch() != epoch) revert StaleEpoch();
    }
    function _before(uint256 a, uint256 b) private view returns (bool) {
        Order storage x = orders[a]; Order storage y = orders[b];
        return x.price == y.price ? a < b : x.bid ? x.price > y.price : x.price < y.price;
    }
    function _link(uint256 id, uint256 hint) private {
        Order storage o = orders[id]; Book storage book = books[o.asset][o.bid];
        uint256 previous = hint;
        if (previous != 0) {
            Order storage p = orders[previous];
            if (p.status != Status.Open || p.asset != o.asset || p.bid != o.bid || !_before(previous, id)) revert BadHint();
        }
        uint256 cursor = previous == 0 ? book.head : orders[previous].next;
        uint256 n;
        while (cursor != 0 && _before(cursor, id)) {
            if (++n > MAX_INSERT_STEPS) revert HintTooFar();
            previous = cursor; cursor = orders[cursor].next;
        }
        o.previous = previous; o.next = cursor;
        if (previous == 0) book.head = id; else orders[previous].next = id;
        if (cursor == 0) book.tail = id; else orders[cursor].previous = id;
        ++book.count;
    }
    function _unlink(uint256 id) private {
        Order storage o = orders[id]; Book storage book = books[o.asset][o.bid];
        if (o.previous == 0) book.head = o.next; else orders[o.previous].next = o.next;
        if (o.next == 0) book.tail = o.previous; else orders[o.next].previous = o.previous;
        o.previous = 0; o.next = 0; --book.count;
    }
    function _collect(address asset, uint256 amount) private {
        if (asset == address(0)) { if (msg.value != amount) revert ExactPayment(); }
        else {
            if (msg.value != 0) revert ExactPayment();
            uint256 before_ = IERC20(asset).balanceOf(address(this));
            IERC20(asset).safeTransferFrom(msg.sender, address(this), amount);
            if (IERC20(asset).balanceOf(address(this)) - before_ != amount) revert ExactPayment();
        }
    }
    /// @dev Isolated subcall: even a nonstandard token returning false after moving
    /// funds cannot create an unbacked fallback credit. Its subcall is rolled back.
    function deliverToken(address asset, address recipient, uint256 amount) external {
        if (msg.sender != address(this)) revert InternalOnly();
        uint256 before_ = IERC20(asset).balanceOf(address(this));
        uint256 received = IERC20(asset).balanceOf(recipient);
        IERC20(asset).safeTransfer(recipient, amount);
        if (before_ - IERC20(asset).balanceOf(address(this)) != amount || IERC20(asset).balanceOf(recipient) - received != amount) revert ExactPayment();
    }
    function _send(address asset, address recipient, uint256 amount) private returns (bool ok) {
        if (amount == 0) return true;
        if (asset == address(0)) (ok,) = payable(recipient).call{value:amount, gas:30000}("");
        else { try this.deliverToken{gas:150000}(asset,recipient,amount) { ok = true; } catch {} }
        if (ok) emit Paid(asset,recipient,amount);
    }
    function _pay(address asset, address recipient, uint256 amount) private {
        if (amount == 0) return;
        if (!_send(asset,recipient,amount)) {
            credits[recipient][asset] += amount; totalCredits[asset] += amount;
            emit CreditRecorded(recipient,asset,amount);
        }
    }
    function _close(uint256 id, Status status) private {
        Order storage o = orders[id]; uint256 remaining = o.quantity - o.filled;
        _unlink(id); o.status = status;
        uint256 refund;
        if (o.bid) { refund=o.escrow; o.escrow=0; totalEscrow[o.asset]-=refund; }
        else reservedH[o.maker] -= remaining;
        emit Closed(id,status,remaining,refund);
        if (refund != 0) _pay(o.asset,o.maker,refund);
    }
    function _invalid(uint256 id, uint256 epoch) private view returns (Status) {
        Order storage o = orders[id];
        if (o.expiry < block.timestamp) return Status.Expired;
        if (o.epoch != epoch) return Status.StaleEpoch;
        uint256 remaining = o.quantity-o.filled;
        if (Math.mulDiv(remaining,o.price,UNIT)<MIN_GROSS) return Status.Dust;
        if (!o.bid && (h.balanceOf(o.maker)<remaining || h.allowance(o.maker,address(this))<remaining)) return Status.UnavailableH;
        return Status.Open;
    }
    function _reserveRemainder(Order storage bid) private {
        uint256 gross = Math.mulDiv(bid.quantity-bid.filled,bid.price,UNIT);
        uint256 needed = gross + (bid.grossPaid+gross)/200 - bid.feePaid;
        if (bid.escrow > needed) {
            uint256 refund=bid.escrow-needed; bid.escrow=needed; totalEscrow[bid.asset]-=refund;
            _pay(bid.asset,bid.maker,refund);
        }
    }
    function _trade(uint256 bidId, uint256 askId, uint256 epoch) private {
        Order storage bid=orders[bidId]; Order storage ask=orders[askId];
        uint256 b=bid.quantity-bid.filled; uint256 a=ask.quantity-ask.filled;
        uint256 q=b<a?b:a;
        uint256 price=bidId<askId?bid.price:ask.price;
        uint256 gross=Math.mulDiv(q,price,UNIT);
        // A tiny counter-order may not consume an unfillable rounding fragment.
        if (gross<MIN_GROSS) { _close(b<a?bidId:askId,Status.Dust); return; }
        uint256 buyerFee=(bid.grossPaid+gross)/200-bid.feePaid;
        uint256 sellerFee=(ask.grossPaid+gross)/200-ask.feePaid;
        uint256 cost=gross+buyerFee;
        if (bid.escrow<cost) revert ExactPayment();
        bid.filled+=q; ask.filled+=q; bid.grossPaid+=gross; ask.grossPaid+=gross;
        bid.feePaid+=buyerFee; ask.feePaid+=sellerFee; bid.escrow-=cost;
        totalEscrow[bid.asset]-=cost; reservedH[ask.maker]-=q;
        // Existing H checkpoints income for the ORIGINAL seller before moving H.
        uint256 beforeSeller=h.balanceOf(ask.maker);uint256 beforeBuyer=h.balanceOf(bid.maker);
        IERC20(address(h)).safeTransferFrom(ask.maker,bid.maker,q);
        require(beforeSeller-h.balanceOf(ask.maker)==q&&h.balanceOf(bid.maker)-beforeBuyer==q,"EXACT_H_DELIVERY");
        _live(epoch);
        uint256 sequence=++tradeCount[bid.asset];
        trades[bid.asset][sequence]=Trade(bidId,askId,q,price,gross,buyerFee,sellerFee,uint64(block.timestamp));
        emit Traded(bid.asset,sequence,bidId,askId,q,price,gross,buyerFee,sellerFee);
        _pay(bid.asset,ask.maker,gross-sellerFee); _pay(bid.asset,treasury,buyerFee+sellerFee);
        if (ask.filled==ask.quantity) _close(askId,Status.Filled);
        else { Status invalid=_invalid(askId,epoch); if(invalid!=Status.Open)_close(askId,invalid); }
        if (bid.filled==bid.quantity) _close(bidId,Status.Filled);
        else {
            Status invalid=_invalid(bidId,epoch);
            if(invalid!=Status.Open)_close(bidId,invalid); else _reserveRemainder(bid);
        }
    }
    function _match(address asset, uint256 epoch, uint256 maximum) private returns (uint256 fills) {
        uint256 pruned;
        while (fills<maximum && pruned<MAX_PRUNES) {
            uint256 bid=books[asset][true].head; uint256 ask=books[asset][false].head;
            // Prune stale single-sided heads as well; cancellations never need H movement.
            Status invalid;
            if(bid!=0){invalid=_invalid(bid,epoch);if(invalid!=Status.Open){_close(bid,invalid);++pruned;continue;}}
            if(ask!=0){invalid=_invalid(ask,epoch);if(invalid!=Status.Open){_close(ask,invalid);++pruned;continue;}}
            if(bid==0||ask==0||orders[bid].price<orders[ask].price)break;
            if(orders[bid].maker==orders[ask].maker){_close(bid>ask?bid:ask,Status.SelfTradePrevented);++pruned;continue;}
            _trade(bid,ask,epoch);++fills;
        }
    }
    function place(address asset, bool bid, bool protectedMarket, uint256 quantity, uint256 price, uint64 expiry, uint256 expectedEpoch, uint256 hint, uint256 maximumMatches) external payable nonReentrant returns (uint256 id) {
        _asset(asset); _live(expectedEpoch);
        if(quantity==0||quantity>MAX_H||price==0||price>type(uint128).max||expiry<=block.timestamp||expiry>block.timestamp+90 days||Math.mulDiv(quantity,price,UNIT)<MIN_GROSS)revert BadOrder();
        if(maximumMatches==0||maximumMatches>MAX_MATCHES)revert BadBound();
        uint256 escrow;
        if(bid){uint256 gross=Math.mulDiv(quantity,price,UNIT);escrow=gross+gross/200;_collect(asset,escrow);totalEscrow[asset]+=escrow;}
        else {
            if(msg.value!=0)revert ExactPayment();
            uint256 needed=reservedH[msg.sender]+quantity;
            if(h.balanceOf(msg.sender)<needed||h.allowance(msg.sender,address(this))<needed)revert InsufficientH();
            reservedH[msg.sender]=needed;
        }
        id=nextOrder++;
        orders[id]=Order(msg.sender,asset,bid,protectedMarket,Status.Open,expiry,expectedEpoch,quantity,0,price,0,0,escrow,0,0);
        owned[msg.sender].push(id);
        _link(id,hint);emit Placed(id,msg.sender,asset,bid,protectedMarket,quantity,price,expiry,expectedEpoch);
        _match(asset,expectedEpoch,maximumMatches);
    }
    function matchPair(address asset, uint256 expectedEpoch, uint256 maximumMatches) external nonReentrant returns(uint256) {
        _asset(asset);_live(expectedEpoch);if(maximumMatches==0||maximumMatches>MAX_MATCHES)revert BadBound();
        return _match(asset,expectedEpoch,maximumMatches);
    }
    function cancel(uint256 id) external nonReentrant {
        Order storage o=orders[id];if(o.status!=Status.Open||o.maker!=msg.sender)revert MakerOnly();_close(id,Status.Cancelled);
    }
    function prune(uint256 id) external nonReentrant {
        if(orders[id].status!=Status.Open)revert BadOrder();Status reason=_invalid(id,h.lossEpoch());if(reason==Status.Open)revert BadOrder();_close(id,reason);
    }
    function withdrawCredit(address asset, address recipient) external nonReentrant {
        _asset(asset);if(recipient==address(0)||recipient==address(this))revert BadOrder();
        uint256 amount=credits[msg.sender][asset];if(amount==0)revert NoCredit();
        credits[msg.sender][asset]=0;totalCredits[asset]-=amount;
        if(!_send(asset,recipient,amount))revert ExactPayment();
        emit CreditWithdrawn(msg.sender,asset,recipient,amount);
    }
    function findHint(address asset, bool bid, uint256 price, uint256 start, uint256 maximum) external view returns(uint256 previous,uint256 next,bool complete) {
        _asset(asset);if(maximum==0||maximum>256)revert BadBound();
        Book storage book=books[asset][bid];
        if(book.tail!=0&&(bid?orders[book.tail].price>=price:orders[book.tail].price<=price))return(book.tail,0,true);
        if(start!=0){Order storage p=orders[start];if(p.status!=Status.Open||p.asset!=asset||p.bid!=bid||(bid?p.price<price:p.price>price))revert BadHint();}
        previous=start;next=start==0?book.head:orders[start].next;
        for(uint256 n;n<maximum&&next!=0;++n){if(bid?orders[next].price<price:orders[next].price>price)return(previous,next,true);previous=next;next=orders[next].next;}
        complete=next==0||(bid?orders[next].price<price:orders[next].price>price);
    }
    function readBook(address asset, bool bid, uint256 start, uint256 maximum) external view returns(uint256[] memory ids,Order[] memory rows,uint256 next) {
        _asset(asset);if(maximum==0||maximum>MAX_READ)revert BadBound();next=start==0?books[asset][bid].head:start;
        if(next!=0){Order storage first=orders[next];if(first.status!=Status.Open||first.asset!=asset||first.bid!=bid)revert BadHint();}
        ids=new uint256[](maximum);rows=new Order[](maximum);uint256 count;
        while(next!=0&&count<maximum){ids[count]=next;rows[count]=orders[next];next=orders[next].next;++count;}
        assembly("memory-safe"){mstore(ids,count) mstore(rows,count)}
    }
    function quoteReserve(uint256 quantity,uint256 price) external pure returns(uint256 gross,uint256 fee,uint256 total) {
        gross=Math.mulDiv(quantity,price,UNIT);fee=gross/200;total=gross+fee;
    }
    function ownedCount(address user) external view returns(uint256){return owned[user].length;}
    function readOwned(address user,uint256 start,uint256 maximum) external view returns(uint256[] memory ids,Order[] memory rows,uint256 next){
        if(maximum==0||maximum>MAX_READ)revert BadBound();next=start==0?owned[user].length:start;if(next>owned[user].length)revert BadBound();
        ids=new uint256[](maximum);rows=new Order[](maximum);uint256 count;
        while(next!=0&&count<maximum){uint256 id=owned[user][--next];ids[count]=id;rows[count]=orders[id];++count;}
        assembly("memory-safe"){mstore(ids,count) mstore(rows,count)}
    }
    function readTrades(address asset,uint256 start,uint256 maximum) external view returns(uint256[] memory ids,Trade[] memory rows,uint256 next){
        _asset(asset);if(maximum==0||maximum>MAX_READ)revert BadBound();next=start==0?tradeCount[asset]:start;if(next>tradeCount[asset])revert BadBound();
        ids=new uint256[](maximum);rows=new Trade[](maximum);uint256 count;
        while(next!=0&&count<maximum){ids[count]=next;rows[count]=trades[asset][next--];++count;}
        assembly("memory-safe"){mstore(ids,count) mstore(rows,count)}
    }
}
