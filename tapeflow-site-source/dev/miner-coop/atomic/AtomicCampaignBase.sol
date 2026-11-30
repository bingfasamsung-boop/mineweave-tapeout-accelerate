// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "../contracts/MinerShares.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";

interface IWrappedNative is IERC20 { function deposit() external payable; }

/// @notice Exact slot accounting with direct original-recipient payments. Credits are failure recovery only.
abstract contract AtomicCampaignBase is ReentrancyGuard, IERC721Receiver, IERC1155Receiver {
    using SafeERC20 for IERC20;
    uint256 public constant MAX_PARTS = 20;
    uint256 public constant MAX_REFUND_GAS_PRICE = 2 gwei; // local trial parameter, not an approved production policy
    uint256 public constant MAX_REFUND_REIMBURSEMENT = 0.001 ether;
    uint256 public constant PROCUREMENT_GAS_LIMIT = 6000000;
    uint256 public constant WRAPPED_PAYOUT_GAS = 150000;
    function paymentVersion() external pure returns(uint256){return 2;}
    function atomicVersion() external pure returns(uint256){return 1;}
    uint256 private receivingSeries;
    uint256 private receivingParts;
    address private receivingCollection;
    uint256 private receivingToken;
    bool private receivingNft;
    address public immutable platform;
    address public immutable treasury;
    address public executor;
    IWholeMarket public immutable market;
    IMiningSource public immutable mining;
    MinerShares public immutable shares;
    VaultFactory public immutable factory;
    uint256 public immutable feeBps;
    IWrappedNative public immutable wrappedNative;
    uint256 public nextCampaign = 1;
    enum State { Funding, Buying, Active, Refunding, Refunded }
    struct Campaign {
        address initiator; address collection; uint256 tokenId; uint256 listing; address seller;
        uint96 price; uint256 parts; uint256 fee; uint256 deadline; bool listed;
        State state; uint256 sold; uint256 raised; uint256 reserve; uint256 series; bytes32 reason;
    }
    mapping(uint256 => Campaign) public campaigns;
    mapping(uint256 => mapping(uint256 => address)) public slotOwner;
    mapping(uint256 => mapping(address => uint256)) public paidIn;
    mapping(uint256 => mapping(address => uint256)) public units;
    mapping(uint256 => mapping(address => uint256)) public wrappedRefund;
    mapping(uint256 => mapping(address => uint256)) public refundedTotal;
    mapping(uint256 => address[]) private participants;
    mapping(address => uint256) public nativeCredit;
    mapping(bytes32 => uint256) public openCampaign;
    event CampaignCreated(uint256 indexed id, address indexed initiator, uint256 parts, uint256 target, bool listed);
    event Contributed(uint256 indexed id, address indexed who, uint256 units, uint256 paid);
    event StatusChanged(uint256 indexed id, State state, bytes32 reason);
    event ProcurementFailure(uint256 indexed id,bytes32 revertHash);
    event Refund(uint256 indexed id, address indexed to, uint256 amount, bool delivered, bool wrapped);
    event RefundGas(uint256 indexed id, address indexed initiator, uint256 reimbursed);
    event CreditWithdrawn(address indexed owner,address indexed recipient,uint256 amount);
    event ExecutorConfigured(address indexed executor);
    // kind: 0 voluntary exit, 1 failed-campaign refund, 2 successful fee,
    // 3 initiator reserve return, 4 refund gas reimbursement.
    event DirectPayment(uint8 indexed kind,uint256 indexed campaign,address indexed to,uint256 amount,bool delivered,bool wrapped);
    constructor(address platform_, address treasury_, address market_, address mining_, address shares_, address factory_, address wrapped_, uint256 feeBps_) {
        require(platform_!=address(0)&&treasury_!=address(0)&&market_.code.length>0&&mining_.code.length>0&&shares_.code.length>0&&factory_.code.length>0&&wrapped_.code.length>0,"INVALID_SYSTEM_CONFIG");
        require(feeBps_ == 100, "FIXED_CROWD_FEE");
        require(address(MinerShares(shares_).factory())==factory_&&VaultFactory(factory_).ledger()==shares_&&address(MinerShares(shares_).mining())==mining_,"EXISTING_SYSTEM_BINDINGS_REQUIRED");
        platform = platform_; treasury = treasury_; market = IWholeMarket(market_); mining = IMiningSource(mining_);
        shares = MinerShares(shares_); factory = VaultFactory(factory_); wrappedNative = IWrappedNative(wrapped_); feeBps = feeBps_;
    }
    /// @notice One-time, narrow execution role; never grants NFT rescue, minting or arbitrary withdrawals.
    /// The initiator and platform remain able to execute if the automation wallet is unavailable.
    function configureExecutor(address executor_) external {
        require(msg.sender==platform && executor==address(0) && executor_!=address(0),"EXECUTOR_CONFIG_ONCE");
        executor=executor_; emit ExecutorConfigured(executor_);
    }
    function people(uint256 id) external view returns(address[] memory) { return participants[id]; }
    /// @notice Legacy create-only form remains available; msg.value is ONLY the refund reserve.
    function create(uint256 listing,uint256 parts,uint256 deadline,bool listed) external payable nonReentrant returns(uint256 id) {
        return _create(listing,parts,deadline,listed,msg.value);
    }
    /// @notice Creation and the caller's optional initial contribution are one atomic transaction.
    /// No router, privileged minting, automatic procurement, or external beneficiary is involved.
    function createAndContribute(uint256 listing,uint256 parts,uint256 deadline,bool listed,uint256 initialUnits,uint256 refundReserve,uint256 expectedTarget) external payable nonReentrant returns(uint256 id) {
        return _createAndContribute(listing,parts,deadline,listed,initialUnits,refundReserve,expectedTarget);
    }
    function _createAndContribute(uint256 listing,uint256 parts,uint256 deadline,bool listed,uint256 initialUnits,uint256 refundReserve,uint256 expectedTarget) internal returns(uint256 id) {
        require(initialUnits<=parts,"BAD_INITIAL_UNITS");
        id=_create(listing,parts,deadline,listed,refundReserve);
        Campaign storage c=campaigns[id];
        require(expectedTarget==uint256(c.price)+c.fee,"TARGET_CHANGED");
        uint256 cost=initialUnits==0?0:quote(id,initialUnits);
        require(msg.value==refundReserve+cost,"EXACT_INITIAL_PAYMENT_REQUIRED");
        if(initialUnits>0)_contribute(id,initialUnits,cost);
    }
    function _create(uint256 listing,uint256 parts,uint256 deadline,bool listed,uint256 refundReserve) internal returns(uint256 id) {
        require(!shares.paused()&&parts>0&&parts<=MAX_PARTS&&deadline>block.timestamp&&deadline<=block.timestamp+30 days,"BAD_CAMPAIGN");
        require(refundReserve>=0.001 ether&&refundReserve<=0.05 ether,"REFUND_RESERVE_REQUIRED");
        (address seller,address collection,uint256 tokenId,uint96 price,,bool valid)=market.listingView(listing);
        require(valid&&price>0&&mining.eligible(collection,tokenId)&&IERC721(collection).ownerOf(tokenId)==seller,"OFFER_NOT_ELIGIBLE");
        bytes32 key=keccak256(abi.encode(collection,tokenId));
        uint256 previous=openCampaign[key];
        require(previous==0||campaigns[previous].state!=State.Funding,"ALREADY_FUNDRAISING");
        require(shares.activeSeries(key)==0,"ALREADY_LOCKED");
        uint256 principal=_principal(listing,deadline,price);
        require(principal>0&&principal<=price,"INVALID_PRINCIPAL");
        uint256 fee=principal*feeBps/10000;
        id=nextCampaign++;
        campaigns[id]=Campaign(msg.sender,collection,tokenId,listing,seller,price,parts,fee,deadline,listed,State.Funding,0,0,refundReserve,0,bytes32(0));
        openCampaign[key]=id;
        emit CampaignCreated(id,msg.sender,parts,uint256(price)+fee,listed);
        _sourceCreated(id,listing,principal,price,fee);
    }
    function _principal(uint256,uint256,uint256 price) internal view virtual returns(uint256){return price;}
    function _sourceCreated(uint256,uint256,uint256,uint256,uint256) internal virtual {}
    function slotPrice(uint256 id, uint256 slot) public view returns(uint256) {
        Campaign storage c = campaigns[id]; require(slot < c.parts, "BAD_SLOT");
        uint256 total = uint256(c.price) + c.fee;
        return total * (slot+1) / c.parts - total * slot / c.parts;
    }
    function quote(uint256 id, uint256 quantity) public view returns(uint256 value) {
        Campaign storage c = campaigns[id]; require(quantity > 0 && quantity <= c.parts - c.sold, "NOT_ENOUGH_SHARES");
        uint256 count;
        for(uint256 i; i < c.parts && count < quantity; ++i) if(slotOwner[id][i] == address(0)) { value += slotPrice(id,i); count++; }
    }
    function check(uint256 id) public view returns(bytes32) {
        Campaign storage c = campaigns[id];
        if(c.initiator == address(0)) return bytes32("UNKNOWN");
        if(block.timestamp >= c.deadline) return bytes32("EXPIRED");
        (address seller, address collection, uint256 tokenId, uint96 price,, bool valid) = market.listingView(c.listing);
        if(!valid || seller != c.seller || collection != c.collection || tokenId != c.tokenId) return bytes32("OFFER_SOLD_OR_REMOVED");
        if(price != c.price) return bytes32("PRICE_CHANGED");
        if(IERC721(collection).ownerOf(tokenId) != seller) return bytes32("OWNER_CHANGED");
        if(!mining.eligible(collection,tokenId)) return bytes32("MINING_INELIGIBLE");
        return bytes32(0);
    }
    function contribute(uint256 id,uint256 quantity) external payable nonReentrant {_contribute(id,quantity,msg.value);}
    function _contribute(uint256 id,uint256 quantity,uint256 value) internal {
        Campaign storage c = campaigns[id]; require(c.state == State.Funding && !shares.paused(), "NOT_FUNDING");
        require(check(id) == bytes32(0), "OFFER_CHANGED_ABORT_REQUIRED");
        uint256 cost = quote(id,quantity); require(value == cost, "EXACT_QUOTE_REQUIRED");
        if(units[id][msg.sender] == 0) participants[id].push(msg.sender);
        uint256 count;
        for(uint256 i; i < c.parts && count < quantity; ++i) if(slotOwner[id][i] == address(0)) { slotOwner[id][i] = msg.sender; count++; }
        units[id][msg.sender] += quantity; paidIn[id][msg.sender] += cost; c.sold += quantity; c.raised += cost;
        emit Contributed(id,msg.sender,quantity,cost);
    }
    function withdrawContribution(uint256 id) external nonReentrant {
        Campaign storage c = campaigns[id]; require(c.state == State.Funding && units[id][msg.sender] > 0, "NO_FUNDING_POSITION");
        uint256 amount = paidIn[id][msg.sender]; uint256 count = units[id][msg.sender];
        paidIn[id][msg.sender] = 0; units[id][msg.sender] = 0; c.sold -= count; c.raised -= amount;
        for(uint256 i; i < c.parts; ++i) if(slotOwner[id][i] == msg.sender) slotOwner[id][i] = address(0);
        address[] storage list = participants[id]; for(uint256 i; i < list.length; ++i) if(list[i] == msg.sender) { list[i] = list[list.length-1]; list.pop(); break; }
        _settleNative(msg.sender,amount,0,id); // direct to the ORIGINAL participant; debt only if both channels fail
    }
    function terminate(uint256 id) external nonReentrant {
        Campaign storage c = campaigns[id]; require(c.state == State.Funding, "NOT_FUNDING");
        bytes32 why;
        // An unavailable adapter/expired certificate must not strand the initiator's exit.
        // Outsiders still need a positively proven failure; unknown state is NOT failure.
        try this.check(id) returns(bytes32 result){why=result;}
        catch{require(msg.sender==c.initiator,"INITIATOR_OR_PROVEN_FAILURE");why=bytes32("INITIATOR_CANCELLED");}
        require(msg.sender == c.initiator || why != bytes32(0), "INITIATOR_OR_PROVEN_FAILURE");
        _fail(id, why == bytes32(0) ? bytes32("INITIATOR_CANCELLED") : why);
    }
    function _fail(uint256 id, bytes32 why) internal {
        Campaign storage c = campaigns[id]; c.state = State.Refunding; c.reason = why;
        openCampaign[keccak256(abi.encode(c.collection,c.tokenId))] = 0;
        emit StatusChanged(id,State.Refunding,why);
        if(c.raised == 0) _finishRefund(id);
    }
    function fulfill(uint256 id) external nonReentrant {
        require(!shares.paused(),"BUSINESS_PAUSED");
        Campaign storage c = campaigns[id]; require(c.state == State.Funding && c.sold == c.parts, "NOT_FULL");
        require(msg.sender==c.initiator || msg.sender==platform || msg.sender==executor,"AUTHORIZED_PROCUREMENT_ONLY");
        require(gasleft()>=PROCUREMENT_GAS_LIMIT+800000,"PROCUREMENT_GAS_REQUIRED");
        bytes32 why = check(id); if(why != bytes32(0)) { _fail(id,why); return; }
        c.state = State.Buying;
        // External self-call gives procurement a rollback boundary. A failed purchase persists a refundable status.
        try this.procure{gas:PROCUREMENT_GAS_LIMIT}(id) returns(uint256 series) {
            c.state = State.Active; c.series = series; c.raised = 0;
            uint256 reserve=c.reserve;c.reserve=0;
            _settleNative(treasury,c.fee,2,id);_settleNative(c.initiator,reserve,3,id);
            openCampaign[keccak256(abi.encode(c.collection,c.tokenId))] = 0;
            emit StatusChanged(id,State.Active,bytes32(0));
        } catch(bytes memory data) { emit ProcurementFailure(id,keccak256(data)); _fail(id,bytes32("PURCHASE_FAILED")); }
    }
    /// @notice Buy, deposit into the existing ledger's vault, and deliver existing receipts atomically.
    /// No new ledger, factory, rescue authority, or secondary market is created.
    function procure(uint256 id) external returns(uint256 series) {
        require(msg.sender == address(this), "SELF_ONLY"); Campaign storage c=campaigns[id];
        uint256 expectedSeries=shares.nextSeries();
        receivingCollection=c.collection;receivingToken=c.tokenId;receivingNft=true;
        market.buy{value:c.price}(c.listing,c.price);
        require(IERC721(c.collection).ownerOf(c.tokenId)==address(this),"SOURCE_CUSTODY_REQUIRED");
        receivingNft=false;receivingCollection=address(0);receivingToken=0;
        IERC721(c.collection).approve(address(shares),c.tokenId);
        receivingSeries=expectedSeries;receivingParts=c.parts;
        series=shares.lockMiner(c.collection,c.tokenId,c.parts);
        require(series==expectedSeries&&receivingParts==0&&shares.balanceOf(address(this),series)==c.parts,"SOURCE_ISSUANCE_REQUIRED");
        receivingSeries=0;
        address vault=shares.rescueController().custodian(series);
        require(IERC721(c.collection).ownerOf(c.tokenId)==vault&&factory.created(vault),"SOURCE_VAULT_REQUIRED");
        address[] storage users=participants[id];
        for(uint256 i;i<users.length;++i)shares.safeTransferFrom(address(this),users[i],series,units[id][users[i]],"");
        require(shares.balanceOf(address(this),series)==0&&shares.primaryRemaining(series,address(this))==0,"SOURCE_ALL_RECEIPTS_REQUIRED");
    }
    function onERC721Received(address,address,uint256 tokenId,bytes calldata) external override returns(bytes4){
        require(receivingNft&&msg.sender==receivingCollection&&tokenId==receivingToken,"UNEXPECTED_SOURCE_NFT");
        receivingNft=false;return this.onERC721Received.selector;
    }
    function onERC1155Received(address operator,address from,uint256 id,uint256 value,bytes calldata) external override returns(bytes4){
        require(msg.sender==address(shares)&&operator==address(this)&&from==address(0)&&id==receivingSeries&&value==receivingParts&&value>0,"UNEXPECTED_SOURCE_RECEIPTS");
        receivingParts=0;return this.onERC1155Received.selector;
    }
    function onERC1155BatchReceived(address,address,uint256[] calldata,uint256[] calldata,bytes calldata) external pure override returns(bytes4){revert("NO_BATCH_RECEIPTS");}
    function supportsInterface(bytes4 id) external pure override returns(bool){return id==type(IERC1155Receiver).interfaceId||id==type(IERC165).interfaceId;}
    function topUpReserve(uint256 id) external payable {
        Campaign storage c = campaigns[id]; require(msg.sender == c.initiator && (c.state == State.Funding || c.state == State.Refunding) && msg.value > 0, "INITIATOR_ONLY"); c.reserve += msg.value;
    }
    function refund(uint256 id, uint256 start, uint256 count) external nonReentrant {
        uint256 gasStart = gasleft(); Campaign storage c = campaigns[id];
        require(c.state == State.Refunding && (msg.sender == c.initiator || msg.sender == platform || msg.sender == executor) && count > 0 && count <= MAX_PARTS && tx.gasprice <= MAX_REFUND_GAS_PRICE, "INITIATOR_REFUND_ONLY");
        _refundOriginalRecipients(id,start,count);
        uint256 gasBudget = (gasStart-gasleft()+45000)*tx.gasprice;
        require(gasBudget <= MAX_REFUND_REIMBURSEMENT && c.reserve >= gasBudget, "INITIATOR_GAS_RESERVE_LOW");
        c.reserve -= gasBudget; _settleNative(msg.sender,gasBudget,4,id);
        emit RefundGas(id,msg.sender,gasBudget);
        if(c.raised == 0) _finishRefund(id);
    }
    /// @notice Future high gas or a depleted reimbursement budget must not permanently freeze refunds.
    /// Only the original initiator can use this route and pays its gas directly, preserving the fee policy.
    function refundByInitiator(uint256 id,uint256 start,uint256 count) external nonReentrant {
        Campaign storage c=campaigns[id];
        require(msg.sender==c.initiator && c.state==State.Refunding && count>0 && count<=MAX_PARTS,"INITIATOR_DIRECT_REFUND_ONLY");
        _refundOriginalRecipients(id,start,count);
        if(c.raised==0)_finishRefund(id);
    }
    function _refundOriginalRecipients(uint256 id,uint256 start,uint256 count) internal {
        Campaign storage c=campaigns[id];
        address[] storage users = participants[id]; require(start < users.length, "REFUND_RANGE");
        uint256 end = start + count > users.length ? users.length : start + count;
        uint256 progress;
        for(uint256 i = start; i < end; ++i) {
            address to = users[i]; uint256 amount = paidIn[id][to]; if(amount == 0) continue;
            paidIn[id][to] = 0;
            (bool ok,bool wrapped)=_sendNative(to,amount);
            if(wrapped)wrappedRefund[id][to]+=amount;
            emit DirectPayment(1,id,to,amount,ok,wrapped);
            if(ok) { c.raised -= amount; progress += amount; refundedTotal[id][to]+=amount; emit Refund(id,to,amount,true,wrapped); }
            else { paidIn[id][to] = amount; emit Refund(id,to,amount,false,false); }
        }
        require(progress > 0, "NO_REFUND_PROGRESS");
    }
    function _finishRefund(uint256 id) internal { Campaign storage c = campaigns[id]; c.state = State.Refunded; uint256 reserve=c.reserve;c.reserve=0;_settleNative(c.initiator,reserve,3,id);emit StatusChanged(id,State.Refunded,c.reason); }
    function _sendNative(address to,uint256 amount) private returns(bool ok,bool wrapped){
        if(amount==0)return (true,false);
        (ok,)=to.call{value:amount,gas:30000}("");
        if(!ok){try this.refundWrapped{gas:WRAPPED_PAYOUT_GAS}(to,amount){ok=true;wrapped=true;}catch{}}
    }
    function _settleNative(address to,uint256 amount,uint8 kind,uint256 id) private {
        if(amount==0)return;
        (bool ok,bool wrapped)=_sendNative(to,amount);
        if(!ok)nativeCredit[to]+=amount; // original recipient only; never platform-owned surplus
        emit DirectPayment(kind,id,to,amount,ok,wrapped);
    }
    function refundWrapped(address to,uint256 amount) external {
        require(msg.sender==address(this),"SELF_ONLY");
        uint256 beforeBalance=wrappedNative.balanceOf(to);uint256 beforeOwn=wrappedNative.balanceOf(address(this));
        wrappedNative.deposit{value:amount}(); IERC20(address(wrappedNative)).safeTransfer(to,amount);
        require(wrappedNative.balanceOf(to)-beforeBalance==amount&&wrappedNative.balanceOf(address(this))==beforeOwn,"WRAPPED_REFUND_FAILED");
    }
    function withdrawCredit() external nonReentrant { _withdrawCredit(msg.sender); }
    /// @notice Only the credit owner can choose an alternative recipient. Automatic refunds remain unchanged.
    function withdrawCreditTo(address recipient) external nonReentrant { require(recipient!=address(0),"RECIPIENT_REQUIRED"); _withdrawCredit(recipient); }
    function _withdrawCredit(address recipient) internal {
        uint256 value = nativeCredit[msg.sender]; require(value > 0, "NO_CREDIT"); nativeCredit[msg.sender] = 0;
        (bool ok,) = recipient.call{value:value}(""); require(ok,"RECIPIENT_REJECTED");
        emit CreditWithdrawn(msg.sender,recipient,value);
    }
}
