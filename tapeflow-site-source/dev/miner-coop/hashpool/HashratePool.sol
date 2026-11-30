// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";

interface IHashrateSource {
    function inspect(address collection,uint256 id) external view returns(uint256 power,bool eligible,bool permanentlyRevoked);
    function pending(address collection,uint256 id) external view returns(uint256);
    function harvest(address collection,uint256 id) external;
}
interface IHashpoolShareBridge {
    function pool() external view returns(address);
    function source() external view returns(address);
    function bem() external view returns(address);
    function lockFrom(address,uint256,uint256) external returns(uint256,uint256);
    function inspectPosition(uint256) external view returns(uint256,bool,bool);
    function pendingPosition(uint256) external view returns(uint256);
    function harvestPosition(uint256) external returns(uint256);
    function release(uint256,uint256,address) external returns(uint256);
    function positionTerms(uint256) external view returns(uint256,uint256,uint256);
    function seriesAsset(uint256) external view returns(address,uint256,uint256);
    function merge(uint256[] calldata) external returns(address,uint256,uint256);
}

/// @notice Bounded, independently deployed pooled-H custody. Legacy contracts are never mutated.
/// Every balance change COLLECTS all bounded upstream income before changing ownership.
/// BEM remains pull-payment credit; collection is separate from payment and never changes ownership.
contract HashratePool is ERC20, IERC721Receiver, ReentrancyGuard {
    using SafeERC20 for IERC20;
    uint256 public constant H = 1e18;
    uint256 public constant ACC = 1e36;
    uint256 public constant MAX_MINERS = 32;
    uint256 public constant MAX_HARVEST = 8;
    uint256 public constant HARVEST_NATIVE_GAS = 1500000;
    uint256 public constant HARVEST_SHARE_GAS = 6000000;
    uint256 public constant MAX_TOTAL_H = 1e30;
    uint256 public constant PROPOSAL_TTL = 1 days;
    IERC20 public immutable bem;
    IHashrateSource public immutable source;
    IHashpoolShareBridge public shareBridge;
    address public immutable proposer;
    address public immutable approver;
    bool public paused;
    bool private expectingNFT;
    address private expectedCollection;
    uint256 private expectedId;
    bool private supplyChange;
    bool private lossBurn;
    struct Miner { address collection; uint256 tokenId; uint256 power; address depositor; bool active; bool writtenOff; bool quarantined; uint256 expectedPower; }
    Miner[] private miners;
    mapping(bytes32=>uint256) public minerSlot;
    uint256[] private active;
    mapping(uint256=>uint256) private activePosition;
    address[] private holders;
    mapping(address=>bool) private knownHolder;
    uint256 public rewardIndex;
    uint256 public recognizedGross;
    uint256 public paidBem;
    uint256 public priorIncome;
    // Donations received with no H outstanding cannot be bought by the next depositor.
    uint256 public orphanBem;
    mapping(address=>uint256) public userIndex;
    mapping(address=>uint256) public credit;
    mapping(address=>uint256) public fractionalCredit;
    uint256 public lossEpoch;
    struct Proposal { uint8 action; uint256 miner; address destination; bytes32 reason; uint64 expiry; bytes32 digest; bool closed; }
    mapping(uint256=>Proposal) public proposals;
    uint256 public nextProposal = 1;
    uint256 public liveProposal;
    bool public lossActive;
    uint256 public lossCursor;
    uint256 public lossHolderCount;
    uint256 public lossBaseSupply;
    uint256 public lossAmount;
    uint256 public lossCarry;
    uint256 public lossBurned;
    event Deposited(uint256 indexed miner,address indexed user,address collection,uint256 tokenId,uint256 power,uint256 oldBem);
    event Redeemed(uint256 indexed miner,address indexed user,uint256 burnedH);
    event Checkpoint(uint256 gross,uint256 index);
    event Harvested(uint256 indexed miner,uint256 amount);
    event HarvestFailed(uint256 indexed miner,bytes reason);
    event Claimed(address indexed user,uint256 amount,uint256 unpaid);
    event Proposed(uint256 indexed id,uint8 action,uint256 miner,address destination,bytes32 digest);
    event Confirmed(uint256 indexed id,bytes32 digest);
    event LossStarted(uint256 indexed miner,uint256 power,uint256 epoch);
    event LossFinished(uint256 burned,uint256 remainingH);
    event Restored(uint256 indexed miner,address indexed from);
    event ShareBridgeConfigured(address indexed bridge);
    event SharesRedeemed(uint256 indexed miner,address indexed user,uint256 quantity,uint256 burnedH);
    event SharesMerged(uint256 indexed miner,uint256[] oldMiners,uint256 retainedH);
    constructor(address bem_,address source_,address proposer_,address approver_) ERC20("TapeFlow Hashrate","H") {
        require(bem_.code.length>0&&IERC20Metadata(bem_).decimals()==8&&source_.code.length>0&&proposer_!=address(0)&&approver_!=address(0)&&proposer_!=approver_,"BAD_CONFIGURATION");
        bem=IERC20(bem_); source=IHashrateSource(source_); proposer=proposer_; approver=approver_;
    }
    function minerCount() external view returns(uint256){return miners.length;}
    function activeCount() external view returns(uint256){return active.length;}
    function miner(uint256 id) external view returns(Miner memory){return miners[id];}
    function activeMiner(uint256 i) external view returns(uint256){return active[i];}
    function holderCount() external view returns(uint256){return holders.length;}
    function holder(uint256 i) external view returns(address){return holders[i];}
    function configureShareBridge(address value) external {
        require(msg.sender==proposer&&address(shareBridge)==address(0)&&miners.length==0&&value.code.length>0,"BRIDGE_CONFIG_ONCE_BEFORE_ASSETS");
        IHashpoolShareBridge b=IHashpoolShareBridge(value);
        require(b.pool()==address(this)&&b.source()==address(source)&&b.bem()==address(bem),"BRIDGE_BINDINGS");
        shareBridge=b;emit ShareBridgeConfigured(value);
    }
    function _inspect(address collection,uint256 id) private view returns(uint256 power,bool ok,bool revoked){
        if(collection==address(shareBridge))return shareBridge.inspectPosition(id);
        (power,ok,revoked)=source.inspect(collection,id);require(power<=type(uint128).max,"POWER_RANGE");power*=H;
    }
    function _sourcePending(address collection,uint256 id) private view returns(uint256){return collection==address(shareBridge)?shareBridge.pendingPosition(id):source.pending(collection,id);}
    function _sourceHarvest(address collection,uint256 id) private {if(collection==address(shareBridge))shareBridge.harvestPosition(id);else source.harvest(collection,id);}
    function _key(address collection,uint256 id) private pure returns(bytes32){return keccak256(abi.encode(collection,id));}
    function _pending(bool verify) private view returns(uint256 amount){
        for(uint256 i;i<active.length;++i){
            Miner storage m=miners[active[i]];
            if(m.quarantined){require(!verify,"CUSTODY_QUARANTINED");continue;}
            require(IERC721(m.collection).ownerOf(m.tokenId)==address(this),"CUSTODY_CHANGED");
            if(verify){(uint256 p,bool ok,)=_inspect(m.collection,m.tokenId); require(ok&&p==m.expectedPower,"ASSET_REVIEW_REQUIRED");}
            // An unreadable upstream call REVERTS. It is never silently replaced with zero.
            amount+=_sourcePending(m.collection,m.tokenId);
        }
    }
    function pendingBem() public view returns(uint256){return _pending(false);}
    function grossIncome() public view returns(uint256){return bem.balanceOf(address(this))+paidBem-priorIncome-orphanBem;}
    function _sync(bool verify) private {
        if(verify)_pending(true);
        uint256 gross=grossIncome();
        require(gross>=recognizedGross,"INCOME_DEFICIT_REPAIR_REQUIRED");
        uint256 delta=gross-recognizedGross;
        if(delta>0){
            if(totalSupply()==0){orphanBem+=delta;return;}
            rewardIndex+=Math.mulDiv(delta,ACC,totalSupply());recognizedGross=gross;emit Checkpoint(gross,rewardIndex);
        }
    }
    function _checkpointAll() private {
        // Ordinary H transfers cannot move uncollected historical income to a new holder.
        // A failing source call reverts the ENTIRE ownership change; zero is never guessed.
        _pending(true);
        for(uint256 i;i<active.length;++i){Miner storage m=miners[active[i]];
            if(_sourcePending(m.collection,m.tokenId)>0)_sourceHarvest(m.collection,m.tokenId);
            require(_sourcePending(m.collection,m.tokenId)==0,"INCOME_NOT_SETTLED");
        }
        _sync(false);
    }
    function _settle(address who) private {
        if(who==address(0))return;
        uint256 delta=rewardIndex-userIndex[who];
        uint256 whole=Math.mulDiv(balanceOf(who),delta,ACC);
        uint256 remainder=mulmod(balanceOf(who),delta,ACC)+fractionalCredit[who];
        credit[who]+=whole+remainder/ACC; fractionalCredit[who]=remainder%ACC; userIndex[who]=rewardIndex;
    }
    function _earned(address who,bool projected) private view returns(uint256){
        uint256 index=rewardIndex;
        if(!lossActive){uint256 gross=grossIncome()+(projected?_pending(false):0);require(gross>=recognizedGross,"INCOME_DEFICIT_REPAIR_REQUIRED");if(totalSupply()>0)index+=Math.mulDiv(gross-recognizedGross,ACC,totalSupply());}
        uint256 delta=index-userIndex[who];
        return credit[who]+Math.mulDiv(balanceOf(who),delta,ACC)+(mulmod(balanceOf(who),delta,ACC)+fractionalCredit[who])/ACC;
    }
    // earned includes an upstream estimate; only fundedClaim is currently payable.
    function earned(address who) external view returns(uint256){return _earned(who,true);}
    function fundedClaim(address who) external view returns(uint256){
        return _earned(who,false);
    }
    function transfer(address to,uint256 amount) public override nonReentrant returns(bool){return super.transfer(to,amount);}
    function transferFrom(address from,address to,uint256 amount) public override nonReentrant returns(bool){return super.transferFrom(from,to,amount);}
    function _update(address from,address to,uint256 value) internal override {
        if(!lossBurn){require(!paused&&!lossActive,"POOL_PAUSED");if(from!=to&&value>0)_checkpointAll();}
        require((from!=address(0)&&to!=address(0))||supplyChange,"SUPPLY_ONLY");
        if(from==address(0))require(totalSupply()+value<=MAX_TOTAL_H,"POOL_POWER_CAP");
        _settle(from);if(to!=from)_settle(to);super._update(from,to,value);
        if(to!=address(0)&&value>0&&!knownHolder[to]){knownHolder[to]=true;holders.push(to);}
    }
    function deposit(address collection,uint256 tokenId,uint256 minimumH) external nonReentrant returns(uint256 id){
        require(!paused&&!lossActive&&active.length<MAX_MINERS&&minerSlot[_key(collection,tokenId)]==0,"DEPOSIT_DISABLED_OR_DUPLICATE");
        require(collection!=address(shareBridge),"USE_SHARE_DEPOSIT");
        (uint256 p,bool ok,)=_inspect(collection,tokenId);require(ok&&p>0&&p>=minimumH,"INELIGIBLE_MINER_OR_MINIMUM_H");
        require(IERC721(collection).ownerOf(tokenId)==msg.sender,"NOT_MINER_OWNER");_checkpointAll();
        expectingNFT=true;expectedCollection=collection;expectedId=tokenId;
        IERC721(collection).safeTransferFrom(msg.sender,address(this),tokenId);
        require(!expectingNFT&&IERC721(collection).ownerOf(tokenId)==address(this),"NFT_NOT_RECEIVED");
        uint256 before=bem.balanceOf(address(this));if(source.pending(collection,tokenId)>0)source.harvest(collection,tokenId);
        uint256 oldIncome=bem.balanceOf(address(this))-before;
        require(source.pending(collection,tokenId)==0,"ENTRY_INCOME_NOT_SETTLED");
        credit[msg.sender]+=oldIncome;priorIncome+=oldIncome;
        id=miners.length;miners.push(Miner(collection,tokenId,p,msg.sender,true,false,false,p));
        minerSlot[_key(collection,tokenId)]=id+1;activePosition[id]=active.length;active.push(id);
        supplyChange=true;_mint(msg.sender,p);supplyChange=false;
        emit Deposited(id,msg.sender,collection,tokenId,p,oldIncome);
    }
    function depositShares(uint256 series,uint256 quantity,uint256 minimumH) external nonReentrant returns(uint256 id){
        address bridge=address(shareBridge);require(bridge!=address(0)&&!paused&&!lossActive&&active.length<MAX_MINERS,"SHARE_DEPOSIT_DISABLED");
        _checkpointAll();(uint256 tokenId,uint256 power)=shareBridge.lockFrom(msg.sender,series,quantity);
        require(power>=minimumH,"MINIMUM_H_NOT_MET");
        require(IERC721(bridge).ownerOf(tokenId)==address(this)&&minerSlot[_key(bridge,tokenId)]==0,"SHARE_COLLATERAL_NOT_RECEIVED");
        uint256 before_=bem.balanceOf(address(this));_sourceHarvest(bridge,tokenId);uint256 oldIncome=bem.balanceOf(address(this))-before_;
        require(_sourcePending(bridge,tokenId)==0,"ENTRY_INCOME_NOT_SETTLED");credit[msg.sender]+=oldIncome;priorIncome+=oldIncome;
        id=miners.length;miners.push(Miner(bridge,tokenId,power,msg.sender,true,false,false,power));
        minerSlot[_key(bridge,tokenId)]=id+1;activePosition[id]=active.length;active.push(id);
        supplyChange=true;_mint(msg.sender,power);supplyChange=false;emit Deposited(id,msg.sender,bridge,tokenId,power,oldIncome);
    }
    function onERC721Received(address,address,uint256 id,bytes calldata) external returns(bytes4){
        require(expectingNFT&&msg.sender==expectedCollection&&id==expectedId,"UNSOLICITED_NFT");expectingNFT=false;return this.onERC721Received.selector;
    }
    function _remove(uint256 id) private {uint256 pos=activePosition[id];uint256 last=active[active.length-1];active[pos]=last;activePosition[last]=pos;active.pop();delete activePosition[id];miners[id].active=false;}
    function redeem(uint256 id) external nonReentrant {
        require(!paused&&!lossActive,"POOL_PAUSED");Miner storage m=miners[id];require(m.active&&!m.writtenOff&&!m.quarantined,"MINER_UNAVAILABLE");
        _checkpointAll();require(_sourcePending(m.collection,m.tokenId)==0,"EXIT_INCOME_NOT_SETTLED");
        supplyChange=true;_burn(msg.sender,m.power);supplyChange=false;_remove(id);delete minerSlot[_key(m.collection,m.tokenId)];
        if(m.collection==address(shareBridge)){(,uint256 q,)=shareBridge.positionTerms(m.tokenId);shareBridge.release(m.tokenId,q,msg.sender);}
        else IERC721(m.collection).safeTransferFrom(address(this),msg.sender,m.tokenId);emit Redeemed(id,msg.sender,m.power);
    }
    function redeemShares(uint256 id,uint256 quantity) external nonReentrant {
        Miner storage m=miners[id];require(!paused&&!lossActive&&m.active&&!m.quarantined&&m.collection==address(shareBridge),"SHARES_UNAVAILABLE");
        (,uint256 q,uint256 unitPower)=shareBridge.positionTerms(m.tokenId);require(quantity>0&&quantity<=q,"SHARE_QUANTITY");
        _checkpointAll();uint256 power=unitPower*quantity;
        supplyChange=true;_burn(msg.sender,power);supplyChange=false;
        require(shareBridge.release(m.tokenId,quantity,msg.sender)==power,"SHARE_BURN_MISMATCH");
        m.power-=power;m.expectedPower-=power;
        if(quantity==q){_remove(id);delete minerSlot[_key(m.collection,m.tokenId)];}
        emit SharesRedeemed(id,msg.sender,quantity,power);
    }
    function mergeShares(uint256[] calldata ids) external nonReentrant returns(uint256 id){
        require(!paused&&!lossActive&&ids.length>0&&ids.length<=MAX_MINERS,"MERGE_DISABLED");_checkpointAll();
        uint256[] memory positions=new uint256[](ids.length);uint256 power;
        for(uint256 i;i<ids.length;++i){Miner storage old=miners[ids[i]];require(old.active&&!old.quarantined&&old.collection==address(shareBridge),"BAD_MERGE_ASSET");for(uint256 j;j<i;++j)require(ids[j]!=ids[i],"DUPLICATE_MINER");positions[i]=old.tokenId;power+=old.power;}
        (uint256 series,,)=shareBridge.positionTerms(positions[0]);(address collection,uint256 tokenId,)=shareBridge.seriesAsset(series);
        require(minerSlot[_key(collection,tokenId)]==0,"DUPLICATE_MINER");
        expectingNFT=true;expectedCollection=collection;expectedId=tokenId;
        shareBridge.merge(positions);require(!expectingNFT&&IERC721(collection).ownerOf(tokenId)==address(this),"MERGE_NOT_RECEIVED");
        (uint256 actual,bool ok,)=_inspect(collection,tokenId);require(ok&&actual>=power&&actual-power<=20,"MERGE_POWER_MISMATCH");
        for(uint256 i;i<ids.length;++i){Miner storage old=miners[ids[i]];_remove(ids[i]);delete minerSlot[_key(old.collection,old.tokenId)];}
        id=miners.length;miners.push(Miner(collection,tokenId,power,address(0),true,false,false,actual));
        minerSlot[_key(collection,tokenId)]=id+1;activePosition[id]=active.length;active.push(id);_sync(false);
        emit SharesMerged(id,ids,power);
    }
    function harvestOne(uint256 id) external returns(uint256 amount){
        require(msg.sender==address(this),"SELF_ONLY");Miner storage m=miners[id];require(m.active&&!m.quarantined,"MINER_UNAVAILABLE");
        uint256 before=bem.balanceOf(address(this));if(_sourcePending(m.collection,m.tokenId)>0)_sourceHarvest(m.collection,m.tokenId);
        require(_sourcePending(m.collection,m.tokenId)==0,"HARVEST_NOT_FUNDED_OR_INCOMPLETE");
        amount=bem.balanceOf(address(this))-before;emit Harvested(id,amount);
    }
    function harvest(uint256[] calldata ids) external nonReentrant {
        require(!lossActive&&ids.length>0&&ids.length<=MAX_HARVEST,"BAD_HARVEST_BATCH");
        // Without this floor, eth_estimateGas can select a cheap all-failed try/catch path,
        // making a healthy legacy distribution appear unavailable. Reserve each call AND EIP150 slack.
        uint256 requiredGas=250000;
        for(uint256 i;i<ids.length;++i){require(ids[i]<miners.length&&miners[ids[i]].active,"MINER_UNAVAILABLE");for(uint256 j;j<i;++j)require(ids[j]!=ids[i],"DUPLICATE_MINER");uint256 budget=miners[ids[i]].collection==address(shareBridge)?HARVEST_SHARE_GAS:HARVEST_NATIVE_GAS;requiredGas+=budget+budget/63+75000;}
        require(gasleft()>=requiredGas,"HARVEST_GAS_RESERVE_REQUIRED");
        // Partial batches distribute only actual cash. Ownership cannot change without collecting all.
        // Harvest funding is allowed even while eligibility is under review. Unknown income still reverts.
        _sync(false);
        for(uint256 i;i<ids.length;++i){uint256 budget=miners[ids[i]].collection==address(shareBridge)?HARVEST_SHARE_GAS:HARVEST_NATIVE_GAS;
            try this.harvestOne{gas:budget}(ids[i]){}catch(bytes memory reason){emit HarvestFailed(ids[i],reason);}}
        _sync(false);
    }
    function claim() external nonReentrant returns(uint256 amount){
        require(!lossActive,"LOSS_SETTLEMENT_ACTIVE");_sync(false);_settle(msg.sender);
        require(bem.balanceOf(address(this))-orphanBem>=recognizedGross+priorIncome-paidBem,"CASH_DEFICIT");
        amount=credit[msg.sender];
        require(amount>0,"HARVEST_REQUIRED_OR_NO_REWARD");credit[msg.sender]-=amount;paidBem+=amount;bem.safeTransfer(msg.sender,amount);emit Claimed(msg.sender,amount,credit[msg.sender]);
    }
    function pause() external {require(msg.sender==proposer||msg.sender==approver,"FIXED_ACTOR_ONLY");paused=true;}
    // Actions: 0 resume; 1 move an exact NFT (quarantines pool); 2 start objectively proven permanent loss.
    function propose(uint8 action,uint256 id,address destination,bytes32 reason) external nonReentrant returns(uint256 n){
        require(msg.sender==proposer&&liveProposal==0&&action<=2&&reason!=bytes32(0)&&!lossActive,"BAD_PROPOSAL");
        if(action!=0){require(id<miners.length&&miners[id].active,"MINER_UNAVAILABLE");if(action==1)require(destination!=address(0)&&destination!=address(this),"BAD_DESTINATION");}
        n=nextProposal++;uint64 expiry=uint64(block.timestamp+PROPOSAL_TTL);
        bytes32 digest=keccak256(abi.encode(block.chainid,address(this),n,action,id,destination,reason,expiry,lossEpoch));
        proposals[n]=Proposal(action,id,destination,reason,expiry,digest,false);liveProposal=n;paused=true;emit Proposed(n,action,id,destination,digest);
    }
    function cancelProposal(uint256 n) external {require((msg.sender==proposer||msg.sender==approver||block.timestamp>proposals[n].expiry)&&liveProposal==n,"NOT_CANCELLABLE");proposals[n].closed=true;liveProposal=0;}
    function confirm(uint256 n,bytes32 digest) external nonReentrant {
        Proposal storage p=proposals[n];require(msg.sender==approver&&liveProposal==n&&!p.closed&&p.digest==digest&&block.timestamp<=p.expiry,"INVALID_CONFIRMATION");
        p.closed=true;liveProposal=0;
        if(p.action==0){_sync(true);paused=false;}
        else if(p.action==1){
            Miner storage m=miners[p.miner];require(!m.quarantined,"ALREADY_QUARANTINED");
            _sync(false);
            // Emergency evacuation must not depend on an available upstream mining contract.
            // Both actors accept external-custody risk; the pool stays paused until exact restoration.
            // Optional collection must leave enough gas to evacuate even if upstream burns its budget.
            if(gasleft()>HARVEST_SHARE_GAS+500000){try this.harvestOne{gas:HARVEST_SHARE_GAS}(p.miner){}catch{}}
            _sync(false);
            m.quarantined=true;IERC721(m.collection).safeTransferFrom(address(this),p.destination,m.tokenId);
        }
        else {
            Miner storage m=miners[p.miner];(,bool ok,bool revoked)=_inspect(m.collection,m.tokenId);require(!ok&&revoked,"NOT_PERMANENTLY_REVOKED");
            // Existing actual BEM debts are never reduced. Collect the other miners before the haircut.
            require(!m.quarantined,"RETURN_ASSET_BEFORE_LOSS");
            require(_sourcePending(m.collection,m.tokenId)==0,"REVOKED_INCOME_REVIEW_REQUIRED");
            for(uint256 i;i<active.length;++i){Miner storage other=miners[active[i]];if(active[i]!=p.miner){require(!other.quarantined,"CUSTODY_QUARANTINED");if(_sourcePending(other.collection,other.tokenId)>0)_sourceHarvest(other.collection,other.tokenId);require(_sourcePending(other.collection,other.tokenId)==0,"INCOME_NOT_SETTLED");}}
            _sync(false);require(bem.balanceOf(address(this))-orphanBem>=recognizedGross+priorIncome-paidBem,"FUND_BEM_BEFORE_LOSS");
            require(m.power<=totalSupply(),"BAD_LOSS");lossActive=true;lossCursor=0;lossHolderCount=holders.length;lossBaseSupply=totalSupply();lossAmount=m.power;lossCarry=0;lossBurned=0;
            m.writtenOff=true;_remove(p.miner);++lossEpoch;emit LossStarted(p.miner,m.power,lossEpoch);
        }
        emit Confirmed(n,digest);
    }
    function restore(uint256 id) external nonReentrant {
        Miner storage m=miners[id];require(paused&&!lossActive&&m.active&&m.quarantined,"NOT_QUARANTINED");
        require(IERC721(m.collection).ownerOf(m.tokenId)==msg.sender,"NOT_MINER_OWNER");
        _sync(false);
        expectingNFT=true;expectedCollection=m.collection;expectedId=m.tokenId;
        IERC721(m.collection).safeTransferFrom(msg.sender,address(this),m.tokenId);
        require(!expectingNFT&&IERC721(m.collection).ownerOf(m.tokenId)==address(this),"NFT_NOT_RECEIVED");
        // Rewards made during external custody must be returned before pool operation resumes.
        if(_sourcePending(m.collection,m.tokenId)>0)_sourceHarvest(m.collection,m.tokenId);require(_sourcePending(m.collection,m.tokenId)==0,"RESTORE_INCOME_NOT_SETTLED");
        m.quarantined=false;_sync(false);emit Restored(id,msg.sender);
    }
    function processLoss(uint256 count) external nonReentrant {
        require(lossActive&&count>0&&count<=64,"BAD_LOSS_BATCH");uint256 end=Math.min(lossCursor+count,lossHolderCount);
        supplyChange=true;lossBurn=true;
        for(uint256 i=lossCursor;i<end;++i){address who=holders[i];_settle(who);uint256 v=balanceOf(who);uint256 burn=Math.mulDiv(v,lossAmount,lossBaseSupply);uint256 rem=mulmod(v,lossAmount,lossBaseSupply)+lossCarry;burn+=rem/lossBaseSupply;lossCarry=rem%lossBaseSupply;if(burn>0){_burn(who,burn);lossBurned+=burn;}}
        lossBurn=false;supplyChange=false;lossCursor=end;
        // Other positions may reference the same revoked physical miner. Complete each bounded
        // write-off while staying paused; only a later dual resume verifies EVERY remaining asset.
        if(end==lossHolderCount){require(lossBurned==lossAmount&&lossCarry==0,"LOSS_CONSERVATION");lossActive=false;_sync(false);emit LossFinished(lossBurned,totalSupply());}
    }
}
