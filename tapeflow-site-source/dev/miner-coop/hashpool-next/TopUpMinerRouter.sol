// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface ITopUpPool is IERC20 {
    struct Miner { address collection; uint256 tokenId; uint256 power; address depositor; bool active; bool writtenOff; bool quarantined; uint256 expectedPower; }
    function bem() external view returns (address);
    function shareBridge() external view returns (address);
    function paused() external view returns (bool);
    function lossEpoch() external view returns (uint256);
    function miner(uint256 id) external view returns (Miner memory);
    function redeem(uint256 id) external;
}
interface ITopUpMarket {
    struct Order { address maker; address asset; bool bid; bool closed; uint64 expiry; uint256 epoch; uint256 quantity; uint256 filled; uint256 price; uint256 grossPaid; uint256 feePaid; uint256 escrow; }
    function h() external view returns (address);
    function bem() external view returns (address);
    function orders(uint256 id) external view returns (Order memory);
    function quote(uint256 id, uint256 quantity) external view returns (uint256 gross, uint256 sideFee, uint256 buyerPays, uint256 sellerReceives);
    function fill(uint256 id, uint256 quantity, uint256 expectedPrice, uint256 maxBuyerPays, uint256 minSellerReceives) external payable;
}

/// @notice Candidate atomic H top-up -> exact pool inventory redemption. No custody admin or extra fee.
/// @dev Integration component only: does not make the unfinished asynchronous H pool deployment-ready.
/// Requires pre-existing user approvals; one execution transaction is not a promise of one authorization.
contract TopUpMinerRouter is IERC721Receiver, ReentrancyGuard {
    using SafeERC20 for IERC20;
    uint256 public constant MAX_FILLS = 8;
    ITopUpPool public immutable pool;
    ITopUpMarket public immutable market;
    address public immutable bem;
    struct Request {
        uint256 minerId;
        bytes32 inventoryDigest;
        uint256 ownedH;
        address quoteAsset; // exactly BNB (zero) or the pool's BEM
        uint256 maxQuote; // includes existing market buyer fees
        uint256 maxRequiredH;
        uint256 lossEpoch;
        uint64 deadline;
    }
    struct Fill { uint256 orderId; uint256 quantity; uint256 expectedPrice; uint256 maxBuyerPays; uint256 minSellerReceives; }
    bool private expectingNFT;
    address private expectedCollection;
    uint256 private expectedTokenId;
    event ToppedUpAndRedeemed(address indexed user, uint256 indexed minerId, address indexed collection, uint256 tokenId, uint256 ownedH, uint256 boughtH, address quoteAsset, uint256 paid);

    constructor(address pool_, address market_) {
        require(pool_.code.length > 0 && market_.code.length > 0, "BAD_BINDINGS");
        pool = ITopUpPool(pool_); market = ITopUpMarket(market_); bem = ITopUpPool(pool_).bem();
        require(ITopUpMarket(market_).h() == pool_ && ITopUpMarket(market_).bem() == bem && bem.code.length > 0 && bem != pool_, "MARKET_POOL_MISMATCH");
    }
    function _inventory(uint256 id) private view returns (ITopUpPool.Miner memory m, bytes32 digest) {
        require(!pool.paused(), "POOL_PAUSED"); m = pool.miner(id);
        require(m.active && !m.writtenOff && !m.quarantined && m.power > 0, "INVENTORY_UNAVAILABLE");
        require(m.collection != pool.shareBridge(), "WHOLE_MINER_ONLY");
        require(IERC721(m.collection).ownerOf(m.tokenId) == address(pool), "CUSTODY_CHANGED");
        digest = keccak256(abi.encode(block.chainid, address(pool), id, m.collection, m.tokenId, m.power, m.expectedPower, pool.lossEpoch()));
    }
    function inventory(uint256 id) external view returns (address collection, uint256 tokenId, uint256 requiredH, bytes32 digest) {
        ITopUpPool.Miner memory m; (m,digest) = _inventory(id); return (m.collection,m.tokenId,m.power,digest);
    }
    function _quote(address user, Request calldata request, Fill[] calldata fills) private view returns (ITopUpPool.Miner memory m, uint256 shortfall, uint256 cost) {
        require(user != address(0) && block.timestamp <= request.deadline && request.lossEpoch == pool.lossEpoch(), "EXPIRED_OR_LOSS_CHANGED");
        bytes32 digest; (m,digest) = _inventory(request.minerId);
        require(digest == request.inventoryDigest && m.power <= request.maxRequiredH, "INVENTORY_QUOTE_CHANGED");
        require(request.quoteAsset == address(0) || request.quoteAsset == bem, "UNSUPPORTED_QUOTE_ASSET");
        require(request.ownedH <= m.power && pool.balanceOf(user) >= request.ownedH, "OWNED_H_CHANGED");
        shortfall = m.power - request.ownedH;
        require(fills.length <= MAX_FILLS && ((shortfall == 0 && fills.length == 0) || (shortfall > 0 && fills.length > 0)), "BAD_FILL_COUNT");
        uint256 bought;
        for (uint256 i; i < fills.length; ++i) {
            Fill calldata f = fills[i];
            for (uint256 j; j < i; ++j) require(fills[j].orderId != f.orderId, "DUPLICATE_ORDER");
            ITopUpMarket.Order memory o = market.orders(f.orderId);
            require(!o.bid && !o.closed && o.maker != address(0) && o.maker != user && o.maker != address(this), "NOT_OTHER_USER_SELL_ORDER");
            require(o.asset == request.quoteAsset && o.epoch == request.lossEpoch && o.expiry >= block.timestamp && o.price == f.expectedPrice, "ORDER_TERMS_CHANGED");
            (,,uint256 pay,uint256 net) = market.quote(f.orderId,f.quantity);
            require(pay <= f.maxBuyerPays && net >= f.minSellerReceives, "ORDER_SLIPPAGE");
            bought += f.quantity; cost += pay;
        }
        require(bought == shortfall && cost <= request.maxQuote, "TOP_UP_OR_BUDGET_MISMATCH");
    }
    /// @notice Snapshot quote only; users must still approve the exact execution constraints.
    function preview(address user, Request calldata request, Fill[] calldata fills) external view returns (uint256 requiredH, uint256 boughtH, uint256 cost) {
        (ITopUpPool.Miner memory m,uint256 missing,uint256 pay) = _quote(user,request,fills); return (m.power,missing,pay);
    }
    function buyAndRedeem(Request calldata request, Fill[] calldata fills) external payable nonReentrant {
        (ITopUpPool.Miner memory m,uint256 missing,uint256 cost) = _quote(msg.sender,request,fills);
        uint256 hBefore = pool.balanceOf(address(this));
        uint256 quoteBefore = IERC20(bem).balanceOf(address(this));
        uint256 nativeBefore = address(this).balance - msg.value;
        if (request.quoteAsset == address(0)) require(msg.value == cost, "EXACT_BNB_REQUIRED");
        else {
            require(msg.value == 0, "NO_BNB_WITH_BEM");
            if (cost > 0) {
                IERC20(bem).safeTransferFrom(msg.sender,address(this),cost);
                require(IERC20(bem).balanceOf(address(this)) == quoteBefore + cost, "NON_EXACT_BEM");
                IERC20(bem).forceApprove(address(market),cost);
            }
        }
        if (request.ownedH > 0) IERC20(address(pool)).safeTransferFrom(msg.sender,address(this),request.ownedH);
        require(pool.balanceOf(address(this)) == hBefore + request.ownedH, "NON_EXACT_OWNED_H");
        for (uint256 i; i < fills.length; ++i) {
            Fill calldata f = fills[i];
            (,,uint256 pay,) = market.quote(f.orderId,f.quantity);
            market.fill{value:request.quoteAsset == address(0) ? pay : 0}(f.orderId,f.quantity,f.expectedPrice,f.maxBuyerPays,f.minSellerReceives);
        }
        if (request.quoteAsset == bem && cost > 0) IERC20(bem).forceApprove(address(market),0);
        require(pool.balanceOf(address(this)) == hBefore + m.power, "PURCHASED_H_MISMATCH");
        (,bytes32 currentDigest) = _inventory(request.minerId);
        require(currentDigest == request.inventoryDigest, "INVENTORY_CHANGED_DURING_FILL");
        expectingNFT = true; expectedCollection = m.collection; expectedTokenId = m.tokenId;
        pool.redeem(request.minerId);
        require(!expectingNFT && IERC721(m.collection).ownerOf(m.tokenId) == address(this), "REDEMPTION_NOT_DELIVERED");
        require(pool.balanceOf(address(this)) == hBefore, "UNEXPECTED_H_RESIDUE");
        IERC721(m.collection).safeTransferFrom(address(this),msg.sender,m.tokenId);
        require(IERC721(m.collection).ownerOf(m.tokenId) == msg.sender, "FINAL_NFT_DELIVERY_FAILED");
        require(IERC20(bem).balanceOf(address(this)) == quoteBefore && address(this).balance == nativeBefore, "UNEXPECTED_PAYMENT_RESIDUE");
        emit ToppedUpAndRedeemed(msg.sender,request.minerId,m.collection,m.tokenId,request.ownedH,missing,request.quoteAsset,cost);
    }
    function onERC721Received(address operator, address from, uint256 id, bytes calldata) external returns (bytes4) {
        require(expectingNFT && msg.sender == expectedCollection && id == expectedTokenId && from == address(pool) && operator == address(pool), "UNSOLICITED_NFT");
        expectingNFT = false; return this.onERC721Received.selector;
    }
}
