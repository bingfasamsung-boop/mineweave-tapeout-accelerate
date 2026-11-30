// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "MinerShares.sol";

contract MinerShareMarket is ReentrancyGuard {
    MinerShares public immutable shares;
    address public immutable treasury;
    uint256 public immutable primaryFeeBps;
    uint256 public immutable secondaryFeeBps;
    uint256 public nextOrder = 1;
    struct Order { address seller; uint256 series; uint256 remaining; uint256 unitPrice; uint256 deadline; bool cancelled; }
    mapping(uint256 => Order) public orders;
    mapping(address => uint256) public credit;
    event Listed(uint256 indexed order, address indexed seller, uint256 series, uint256 quantity, uint256 unitPrice);
    event Filled(uint256 indexed order, address indexed buyer, uint256 quantity, uint256 total, uint256 fee);
    event Cancelled(uint256 indexed order);
    event CreditWithdrawn(address indexed owner,address indexed recipient,uint256 amount);
    constructor(address shares_, address treasury_, uint256 primary_, uint256 secondary_) {
        require(shares_.code.length>0&&treasury_!=address(0),"INVALID_SYSTEM_CONFIG");
        require(primary_ <= 100 && secondary_ <= 100, "FEE_CAP"); shares = MinerShares(shares_); treasury = treasury_; primaryFeeBps = primary_; secondaryFeeBps = secondary_;
    }
    function list(uint256 series, uint256 quantity, uint256 unitPrice, uint256 deadline) external returns(uint256 id) {
        require(!shares.paused() && quantity > 0 && shares.balanceOf(msg.sender,series) >= quantity && unitPrice > 0 && deadline > block.timestamp && deadline <= block.timestamp+30 days, "BAD_ORDER");
        require(!shares.rescueController().rescued(series) && shares.isApprovedForAll(msg.sender,address(this)), "APPROVAL_OR_QUARANTINE");
        id = nextOrder++; orders[id] = Order(msg.sender,series,quantity,unitPrice,deadline,false); emit Listed(id,msg.sender,series,quantity,unitPrice);
    }
    function cancel(uint256 id) external { require(orders[id].seller == msg.sender && !orders[id].cancelled,"SELLER_ONLY"); orders[id].cancelled = true; emit Cancelled(id); }
    function fill(uint256 id, uint256 quantity, uint256 expectedUnitPrice) external payable nonReentrant {
        Order storage o = orders[id];
        require(!o.cancelled && o.seller != msg.sender && block.timestamp < o.deadline && quantity > 0 && quantity <= o.remaining && o.unitPrice == expectedUnitPrice, "ORDER_CHANGED");
        uint256 total = quantity * o.unitPrice; require(msg.value == total, "EXACT_PRICE_REQUIRED");
        uint256 primary = shares.primaryRemaining(o.series,o.seller); if(primary > quantity) primary = quantity;
        uint256 fee = o.unitPrice * primary * primaryFeeBps / 10000 + o.unitPrice * (quantity-primary) * secondaryFeeBps / 10000;
        o.remaining -= quantity;
        shares.safeTransferFrom(o.seller,msg.sender,o.series,quantity,"");
        credit[o.seller] += total-fee; credit[treasury] += fee; emit Filled(id,msg.sender,quantity,total,fee);
    }
    function withdrawCredit() external nonReentrant { _withdrawCredit(msg.sender); }
    function withdrawCreditTo(address recipient) external nonReentrant { require(recipient!=address(0),"RECIPIENT_REQUIRED"); _withdrawCredit(recipient); }
    function _withdrawCredit(address recipient) internal {
        uint256 amount = credit[msg.sender]; require(amount > 0,"NO_CREDIT"); credit[msg.sender] = 0;
        (bool ok,) = recipient.call{value:amount}(""); require(ok,"RECIPIENT_REJECTED");
        emit CreditWithdrawn(msg.sender,recipient,amount);
    }
}
