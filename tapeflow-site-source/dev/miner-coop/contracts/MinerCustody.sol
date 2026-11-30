// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IMiningSource {
    function minerKey(address collection, uint256 tokenId) external pure returns (bytes32);
    function eligible(address collection, uint256 tokenId) external view returns (bool);
    function pending(address collection, uint256 tokenId) external view returns (uint256);
    function claim(address collection, uint256 tokenId) external;
}
interface IWholeMarket {
    function listingView(uint256 id) external view returns (address seller, address collection, uint256 tokenId, uint96 price, uint16 feeBps, bool valid);
    function buy(uint256 id, uint96 expectedPrice) external payable;
}
interface IOriginSource { function originKey(address collection,uint256 tokenId) external view returns(bytes32); }
interface IRebindLedger { function rebindCustody(uint256 series,address vault) external; }
interface ICustodyRegistry {
    function custodian(uint256 series) external view returns (address);
    function rescued(uint256 series) external view returns (bool);
}

/// @notice Each miner has a separate immutable custody account. No keys, upgrades or arbitrary calls.
contract MinerVault is IERC721Receiver, ReentrancyGuard {
    using SafeERC20 for IERC20;
    address public immutable ledger;
    address public immutable controller;
    address public immutable factory;
    IERC721 public immutable collection;
    IERC20 public immutable bem;
    IMiningSource public immutable mining;
    uint256 public immutable tokenId;
    uint256 public immutable series;
    bool public received;
    constructor(address ledger_, address controller_, address bem_, address mining_, address collection_, uint256 tokenId_, uint256 series_) {
        factory = msg.sender; ledger = ledger_; controller = controller_; bem = IERC20(bem_);
        mining = IMiningSource(mining_); collection = IERC721(collection_); tokenId = tokenId_; series = series_;
    }
    function onERC721Received(address, address, uint256 id, bytes calldata) external returns (bytes4) {
        require(msg.sender == address(collection) && id == tokenId && !received, "WRONG_NFT");
        received = true;
        collection.approve(controller, tokenId); // independent rescue, no ledger business call required
        return this.onERC721Received.selector;
    }
    function buy(address market, uint256 listing, uint96 price) external payable {
        require(msg.sender == factory && msg.value == price && !received, "FACTORY_ONLY");
        IWholeMarket(market).buy{value: price}(listing, price);
        require(collection.ownerOf(tokenId) == address(this), "NFT_NOT_RECEIVED");
        if (!received) { received = true; collection.approve(controller, tokenId); }
    }
    function harvest() external nonReentrant returns (uint256 amount) {
        require(msg.sender == ledger && collection.ownerOf(tokenId) == address(this), "LEDGER_OR_CUSTODY");
        // Already-minted BEM remains recoverable even if upstream claiming fails.
        try mining.claim(address(collection), tokenId) {} catch { require(bem.balanceOf(address(this)) > 0, "UPSTREAM_CLAIM_FAILED"); }
        amount = bem.balanceOf(address(this));
        if (amount > 0) bem.safeTransfer(ledger, amount);
    }
    function release(address to) external {
        require(msg.sender == ledger && to != address(0), "LEDGER_ONLY");
        collection.safeTransferFrom(address(this), to, tokenId);
    }
    function sweepRecordedBem() external nonReentrant returns (uint256 amount) {
        require(msg.sender == ledger, "LEDGER_ONLY");
        amount = bem.balanceOf(address(this));
        if (amount > 0) bem.safeTransfer(ledger, amount);
    }
}

contract VaultFactory {
    address public immutable platform;
    address public immutable bem;
    address public immutable mining;
    address public ledger;
    address public controller;
    address public campaign;
    mapping(address => bool) public created;
    constructor(address platform_, address bem_, address mining_) { require(platform_!=address(0)&&bem_.code.length>0&&mining_.code.length>0,"INVALID_SYSTEM_CONFIG"); platform = platform_; bem = bem_; mining = mining_; }
    function configure(address ledger_, address controller_, address campaign_) external {
        require(msg.sender == platform && ledger == address(0) && ledger_ != address(0) && controller_ != address(0) && campaign_ != address(0), "CONFIG_ONCE");
        ledger = ledger_; controller = controller_; campaign = campaign_;
    }
    function create(address collection, uint256 tokenId, uint256 series) public returns (address vault) {
        require(msg.sender == ledger || msg.sender == campaign || msg.sender == controller, "SYSTEM_ONLY");
        vault = address(new MinerVault(ledger, controller, bem, mining, collection, tokenId, series)); created[vault] = true;
    }
    function acquire(address collection, uint256 tokenId, uint256 series, address market, uint256 listing, uint96 price) external payable returns(address vault) {
        require(msg.sender == campaign && msg.value == price, "CAMPAIGN_ONLY");
        vault = create(collection, tokenId, series);
        MinerVault(vault).buy{value: price}(market, listing, price);
    }
}

/// @notice Platform emergency authority can move the NFT but cannot change shares or take BEM.
/// It calls ERC721 directly, independent of paused/broken share business logic.
contract MinerRescueController is ReentrancyGuard {
    address public immutable platform;
    address public immutable emergencySafe;
    VaultFactory public immutable factory;
    mapping(uint256 => address) public custodian;
    mapping(uint256 => bool) public rescued;
    mapping(uint256 => address) public externalOwner;
    mapping(uint256 => bool) public everEvacuated;
    mapping(uint256 => address[]) private custodyHistory;
    event Registered(uint256 indexed series, address vault);
    event EmergencyMoved(uint256 indexed series, address oldVault, address newVault, bytes32 reason);
    event DisasterEvacuated(uint256 indexed series,address from,address recoverySafe,bytes32 reason);
    event EquivalentRightsRestored(uint256 indexed series,address newVault,address collection,uint256 tokenId);
    constructor(address platform_, address factory_,address safe_) { require(platform_!=address(0)&&factory_.code.length>0&&safe_!=address(0),"SAFE_REQUIRED"); platform = platform_; emergencySafe=safe_; factory = VaultFactory(factory_); }
    function register(uint256 series, address vault) external {
        require(msg.sender == factory.ledger() && custodian[series] == address(0) && factory.created(vault), "BAD_REGISTER");
        MinerVault v = MinerVault(vault);
        require(v.series() == series && v.collection().ownerOf(v.tokenId()) == vault && v.collection().getApproved(v.tokenId()) == address(this), "CUSTODY_PROOF");
        custodian[series] = vault; custodyHistory[series].push(vault); emit Registered(series, vault);
    }
    function rescue(uint256 series, bytes32 reason) external nonReentrant returns (address next) {
        require(msg.sender == platform && reason != bytes32(0), "PLATFORM_REASON");
        address old = custodian[series]; require(old != address(0), "UNKNOWN_SERIES");
        MinerVault v = MinerVault(old);
        require(v.collection().ownerOf(v.tokenId()) == old, "CUSTODY_LOST");
        next = factory.create(address(v.collection()), v.tokenId(), series);
        // No harvest, burn, share mutation or business pause check here.
        v.collection().safeTransferFrom(old, next, v.tokenId());
        require(v.collection().ownerOf(v.tokenId()) == next && v.collection().getApproved(v.tokenId()) == address(this), "RESCUE_PROOF");
        custodian[series] = next; custodyHistory[series].push(next); rescued[series] = true;
        emit EmergencyMoved(series, old, next, reason);
    }
    function resume(uint256 series) external {
        require(msg.sender == platform && rescued[series] && externalOwner[series]==address(0), "NOT_RESCUED");
        MinerVault v = MinerVault(custodian[series]);
        require(v.collection().ownerOf(v.tokenId()) == address(v) && v.collection().getApproved(v.tokenId()) == address(this) && v.mining().eligible(address(v.collection()), v.tokenId()), "RESUME_CHECK");
        rescued[series] = false;
    }
    /// @notice Last-resort physical exit, even if ledger logic cannot operate. Destination is fixed at deployment.
    /// Shares are NOT cancelled. This is explicitly custodial, not a trustless or guaranteed redemption promise.
    function evacuate(uint256 series,bytes32 reason) external nonReentrant {
        require(msg.sender==platform && externalOwner[series]==address(0) && reason!=bytes32(0),"PLATFORM_REASON");
        MinerVault v=MinerVault(custodian[series]); require(v.collection().ownerOf(v.tokenId())==address(v),"CUSTODY_LOST");
        v.collection().safeTransferFrom(address(v),emergencySafe,v.tokenId());
        require(v.collection().ownerOf(v.tokenId())==emergencySafe,"EVACUATION_PROOF");
        externalOwner[series]=emergencySafe; rescued[series]=true; everEvacuated[series]=true;
        emit DisasterEvacuated(series,address(v),emergencySafe,reason);
    }
    function restoreFromSafe(uint256 series) external nonReentrant returns(address next) {
        require(msg.sender==platform && externalOwner[series]==emergencySafe,"NOT_EVACUATED");
        MinerVault v=MinerVault(custodian[series]); require(v.collection().ownerOf(v.tokenId())==emergencySafe,"SAFE_NO_LONGER_OWNS");
        next=factory.create(address(v.collection()),v.tokenId(),series);
        // The recovery safe must approve this exact NFT; it cannot be confiscated from an unrelated holder.
        v.collection().safeTransferFrom(emergencySafe,next,v.tokenId());
        custodian[series]=next; custodyHistory[series].push(next); externalOwner[series]=address(0);
        emit EmergencyMoved(series,emergencySafe,next,bytes32("RESTORED_FROM_SAFE"));
    }
    function history(uint256 series) external view returns (address[] memory) { return custodyHistory[series]; }
    // Compatibility for historical local fixtures; the mainnet controller records each approved receiver.
    function isRecoveryOwner(uint256 series,address who) external view returns(bool) { return everEvacuated[series] && who==emergencySafe; }
    /// @notice Restore a reissued wrapper of the SAME logical source miner. Never exchange collateral.
    function restoreEquivalentRights(uint256 series,address collection,uint256 tokenId) external nonReentrant returns(address next){
        require(msg.sender==platform&&externalOwner[series]==emergencySafe&&IERC721(collection).ownerOf(tokenId)==emergencySafe,"SAFE_RESTORE_REQUIRED");
        next=factory.create(collection,tokenId,series);IERC721(collection).safeTransferFrom(emergencySafe,next,tokenId);
        require(IERC721(collection).getApproved(tokenId)==address(this),"RESTORE_RESCUE_APPROVAL");
        // Ledger validates immutable origin identity and uniqueness before changing the physical ID.
        IRebindLedger(factory.ledger()).rebindCustody(series,next);
        custodian[series]=next;custodyHistory[series].push(next);externalOwner[series]=address(0);rescued[series]=true;
        emit EquivalentRightsRestored(series,next,collection,tokenId);
    }
}
