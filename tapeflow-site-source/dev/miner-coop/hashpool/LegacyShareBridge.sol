// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";
import "hashpool/HashratePool.sol";

interface ILegacyShares is IERC1155 {
    function bem() external view returns(address);
    function paused() external view returns(bool);
    function rescueController() external view returns(address);
    function market() external view returns(address);
    function seriesInfo(uint256) external view returns(address,uint256,uint256,address,bool);
    function expected(uint256,address) external view returns(uint256);
    function debt(uint256,address) external view returns(uint256);
    function claim(uint256) external returns(uint256);
    function retryPayment(uint256,address) external;
    function redeemTo(uint256,address) external;
}
interface ILegacyRescue {
    function custodian(uint256) external view returns(address);
    function rescued(uint256) external view returns(bool);
    function externalOwner(uint256) external view returns(address);
}
interface ILegacySellIndex {function hasOpenSellOrders(address,uint256) external view returns(bool);}
interface IBridgePool {
    function bem() external view returns(address);
    function source() external view returns(address);
}

/// @notice Pinned legacy ERC1155 receipts held as collateral, represented by pool-owned position NFTs.
/// No new authority over the old vault. No conversion fees, arbitrary calls, or administrator withdrawals.
/// The only configuration is binding the new pool once, before accepting any collateral.
contract LegacyShareBridge is ERC721, IERC1155Receiver, ReentrancyGuard {
    using SafeERC20 for IERC20;
    uint256 private constant ACC=1e36;
    uint256 private constant UNIT=1e18;
    ILegacyShares public immutable legacy;
    IHashrateSource public immutable source;
    IERC20 public immutable bem;
    address public immutable initializer;
    address public pool;
    uint256 public nextPosition=1;
    struct Position {
        uint256 series;
        uint256 quantity;
        uint256 unitPower;
        uint256 wholePower;
        uint256 index;
        uint256 credit;
        uint256 fraction;
    }
    mapping(uint256=>Position) public positions;
    mapping(uint256=>uint256) public totalLocked;
    mapping(uint256=>uint256) public rewardIndex;
    mapping(uint256=>uint256) public seriesCash;
    uint256 public totalCash;
    bool private receiving;
    address private expectedFrom;
    uint256 private expectedSeries;
    uint256 private expectedQuantity;
    event Bound(address indexed pool);
    event Locked(uint256 indexed position,uint256 indexed series,address indexed depositor,uint256 quantity,uint256 power);
    event Released(uint256 indexed position,address indexed recipient,uint256 quantity);
    event PositionPaid(uint256 indexed position,address indexed owner,uint256 bem);
    event Merged(uint256 indexed series,address collection,uint256 tokenId,uint256 oldDust);

    constructor(address legacy_,address source_,address initializer_) ERC721("TapeFlow pooled legacy collateral","H-COLLATERAL") {
        require(legacy_.code.length>0&&source_.code.length>0&&initializer_!=address(0),"BAD_BRIDGE_CONFIG");
        legacy=ILegacyShares(legacy_);source=IHashrateSource(source_);bem=IERC20(ILegacyShares(legacy_).bem());initializer=initializer_;
        require(address(bem).code.length>0,"BAD_BEM");
    }
    modifier onlyPool(){require(msg.sender==pool&&pool!=address(0),"POOL_ONLY");_;}
    function bindPool(address value) external {
        require(msg.sender==initializer&&pool==address(0)&&value.code.length>0,"BIND_ONCE");
        require(IBridgePool(value).bem()==address(bem)&&IBridgePool(value).source()==address(source),"POOL_BINDINGS");
        pool=value;emit Bound(value);
    }
    function supportsInterface(bytes4 id) public view override(ERC721,IERC165) returns(bool){return id==type(IERC1155Receiver).interfaceId||super.supportsInterface(id);}
    function onERC1155Received(address operator,address from,uint256 id,uint256 value,bytes calldata) external returns(bytes4){
        require(receiving&&msg.sender==address(legacy)&&operator==address(this)&&from==expectedFrom&&id==expectedSeries&&value==expectedQuantity,"UNSOLICITED_SHARES");
        receiving=false;return this.onERC1155Received.selector;
    }
    function onERC1155BatchReceived(address,address,uint256[] calldata,uint256[] calldata,bytes calldata) external pure returns(bytes4){revert("NO_BATCH_DEPOSIT");}
    function seriesAsset(uint256 series) public view returns(address collection,uint256 tokenId,uint256 total){
        bool redeemed;(collection,tokenId,total,,redeemed)=legacy.seriesInfo(series);
        require(!redeemed&&total>0&&total<=20,"INACTIVE_LEGACY_SERIES");
    }
    function positionTerms(uint256 id) external view returns(uint256 series,uint256 quantity,uint256 unitPower){Position storage p=positions[id];require(p.quantity>0,"NO_POSITION");return(p.series,p.quantity,p.unitPower);}
    function _inspectSeries(uint256 series) private view returns(uint256 raw,bool eligible,bool revoked){
        (address collection,uint256 id,)=seriesAsset(series);
        (raw,eligible,revoked)=source.inspect(collection,id);
        ILegacyRescue controller=ILegacyRescue(legacy.rescueController());
        eligible=eligible&&!legacy.paused()&&!controller.rescued(series)&&controller.externalOwner(series)==address(0)
            &&IERC721(collection).ownerOf(id)==controller.custodian(series);
    }
    function inspectPosition(uint256 id) external view returns(uint256 power,bool eligible,bool revoked){
        Position storage p=positions[id];require(p.quantity>0,"NO_POSITION");
        (uint256 raw,bool ok,bool gone)=_inspectSeries(p.series);
        return(p.unitPower*p.quantity,ok&&raw==p.wholePower,gone);
    }
    function _collect(uint256 series) private {
        if(totalLocked[series]==0)return;
        (address collection,uint256 tokenId,)=seriesAsset(series);
        // Legacy expected() catches upstream errors. A strict independent read prevents false zero.
        source.pending(collection,tokenId);
        uint256 before_=bem.balanceOf(address(this));
        if(legacy.debt(series,address(this))>0)legacy.retryPayment(series,address(this));
        if(legacy.expected(series,address(this))>0)legacy.claim(series);
        uint256 received=bem.balanceOf(address(this))-before_;
        if(received>0){seriesCash[series]+=received;totalCash+=received;rewardIndex[series]+=Math.mulDiv(received,ACC,totalLocked[series]);}
    }
    function _settle(Position storage p) private {
        uint256 delta=rewardIndex[p.series]-p.index;
        uint256 remainder=mulmod(p.quantity,delta,ACC)+p.fraction;
        p.credit+=Math.mulDiv(p.quantity,delta,ACC)+remainder/ACC;
        p.fraction=remainder%ACC;p.index=rewardIndex[p.series];
    }
    function pendingPosition(uint256 id) public view returns(uint256){
        Position storage p=positions[id];require(p.quantity>0,"NO_POSITION");
        (address collection,uint256 tokenId,)=seriesAsset(p.series);source.pending(collection,tokenId);
        uint256 uncollected=legacy.expected(p.series,address(this))+legacy.debt(p.series,address(this));
        uint256 index=rewardIndex[p.series]+Math.mulDiv(uncollected,ACC,totalLocked[p.series]);
        uint256 delta=index-p.index;
        return p.credit+Math.mulDiv(p.quantity,delta,ACC)+(mulmod(p.quantity,delta,ACC)+p.fraction)/ACC;
    }
    function lockFrom(address depositor,uint256 series,uint256 quantity) external onlyPool nonReentrant returns(uint256 id,uint256 power){
        (, ,uint256 total)=seriesAsset(series);(uint256 raw,bool ok,)=_inspectSeries(series);
        require(ok&&raw>0&&raw<=type(uint128).max&&quantity>0&&quantity<=total,"INELIGIBLE_SHARES");
        require(!ILegacySellIndex(legacy.market()).hasOpenSellOrders(depositor,series),"CANCEL_LEGACY_SELL_ORDERS_FIRST");
        require(totalLocked[series]+quantity<=total,"COLLATERAL_OVERFLOW");_collect(series);
        uint256 unitPower=raw*UNIT/total;require(unitPower>0,"ZERO_POWER");
        uint256 before_=legacy.balanceOf(address(this),series);
        receiving=true;expectedFrom=depositor;expectedSeries=series;expectedQuantity=quantity;
        legacy.safeTransferFrom(depositor,address(this),series,quantity,"");
        require(!receiving&&legacy.balanceOf(address(this),series)==before_+quantity,"SHARES_NOT_RECEIVED");
        id=nextPosition++;power=unitPower*quantity;
        positions[id]=Position(series,quantity,unitPower,raw,rewardIndex[series],0,0);
        totalLocked[series]+=quantity;_mint(pool,id);emit Locked(id,series,depositor,quantity,power);
    }
    function harvestPosition(uint256 id) external nonReentrant returns(uint256 amount){
        require(ownerOf(id)==msg.sender,"POSITION_OWNER_ONLY");Position storage p=positions[id];
        _collect(p.series);_settle(p);amount=p.credit;p.credit=0;
        if(amount>0){seriesCash[p.series]-=amount;totalCash-=amount;bem.safeTransfer(msg.sender,amount);}
        emit PositionPaid(id,msg.sender,amount);
    }
    function release(uint256 id,uint256 quantity,address recipient) external nonReentrant returns(uint256 power){
        require(ownerOf(id)==msg.sender&&recipient!=address(0)&&recipient!=address(this),"POSITION_OWNER_ONLY");
        Position storage p=positions[id];require(quantity>0&&quantity<=p.quantity&&pendingPosition(id)==0,"SETTLE_BEFORE_RELEASE");
        _settle(p);power=p.unitPower*quantity;p.quantity-=quantity;totalLocked[p.series]-=quantity;
        uint256 series=p.series;if(p.quantity==0){_burn(id);delete positions[id];}
        legacy.safeTransferFrom(address(this),recipient,series,quantity,"");emit Released(id,recipient,quantity);
    }
    function merge(uint256[] calldata ids) external onlyPool nonReentrant returns(address collection,uint256 tokenId,uint256 total){
        require(ids.length>0&&ids.length<=32,"BAD_MERGE_BATCH");uint256 series=positions[ids[0]].series;
        (collection,tokenId,total)=seriesAsset(series);require(totalLocked[series]==total,"ALL_SHARES_REQUIRED");
        uint256 sum;
        for(uint256 i;i<ids.length;++i){uint256 id=ids[i];require(ownerOf(id)==pool&&positions[id].series==series&&pendingPosition(id)==0,"BAD_MERGE_POSITION");sum+=positions[id].quantity;_burn(id);delete positions[id];}
        require(sum==total,"ALL_POSITIONS_REQUIRED");
        uint256 before_=bem.balanceOf(address(this));legacy.redeemTo(series,pool);
        require(IERC721(collection).ownerOf(tokenId)==pool&&legacy.debt(series,address(this))==0,"MERGE_NOT_DELIVERED");
        uint256 dust=seriesCash[series]+bem.balanceOf(address(this))-before_;
        totalCash-=seriesCash[series];seriesCash[series]=0;totalLocked[series]=0;
        if(dust>0)bem.safeTransfer(pool,dust);emit Merged(series,collection,tokenId,dust);
    }
}
