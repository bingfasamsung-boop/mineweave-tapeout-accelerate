// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "LocalMocks.sol";
import "XLayerRigAdapter.sol";

/// @notice All source NFT/bridge state in this file is a SINGLE-EVM simulator, not real BSC custody.
contract MockRigVoucher is ERC721,IERC721Receiver {
    address public immutable relay;
    MockCircuit public immutable original;
    struct Rig { address circuits; uint64 syncedAt; uint256 circuitId; uint256 power; }
    mapping(uint256=>Rig) public rigs;
    mapping(uint256=>bool) public leased;
    struct Checkpoint { uint64 time; address payee; }
    mapping(uint256=>Checkpoint[]) private checkpoints;
    struct Exit { uint256 id; address recipient; bool delivered; }
    mapping(uint256=>Exit) public exits;
    uint256 public nextExit=1;
    event OriginalExitRequested(uint256 indexed messageId,uint256 indexed id,address recipient);
    event OriginalReturned(uint256 indexed messageId,uint256 indexed sourceId,address recipient);
    constructor(address relay_) ERC721("LOCAL X Layer rig rights - SIMULATED SOURCE","LOCAL-RIG") {relay=relay_;original=new MockCircuit();}
    function mint(address to,uint256 id) external {
        require(msg.sender==relay&&rigs[id].circuits==address(0),"LOCAL_RELAY_ONLY_OR_DUPLICATE");
        original.mint(address(this),id+5000);rigs[id]=Rig(address(original),uint64(block.timestamp),id+5000,100);_safeMint(to,id);
    }
    function onERC721Received(address,address,uint256,bytes calldata) external view returns(bytes4){require(msg.sender==address(original),"WRONG_ORIGINAL");return this.onERC721Received.selector;}
    function activeTerm(uint256 id) external view returns(bool active,IRigVoucher.Term memory term){return(leased[id],term);}
    function setLeased(uint256 id,bool value) external {require(msg.sender==relay,"LOCAL_RELAY_ONLY");leased[id]=value;}
    function payeeAt(uint256 id,uint256 time) public view returns(address){Checkpoint[] storage list=checkpoints[id];for(uint256 i=list.length;i>0;--i)if(list[i-1].time<=time)return list[i-1].payee;return address(0);}
    function rewrap(uint256 oldId,uint256 nextId) external{require(msg.sender==relay&&ownerOf(oldId)==relay&&rigs[nextId].circuits==address(0),"LOCAL_SAFE_REWRAP_ONLY");Rig memory r=rigs[oldId];_burn(oldId);rigs[nextId]=Rig(r.circuits,uint64(block.timestamp),r.circuitId,r.power);_safeMint(relay,nextId);}
    function _update(address to,uint256 id,address auth) internal override returns(address from){from=super._update(to,id,auth);checkpoints[id].push(Checkpoint(uint64(block.timestamp),to));}
    function redeem(uint256 id,address recipient) external payable returns(uint256 messageId){
        require(ownerOf(id)==msg.sender&&!leased[id]&&recipient!=address(0)&&msg.value==0.0001 ether,"LOCAL_EXIT_AUTH_OR_FEE");
        _burn(id);messageId=nextExit++;exits[messageId]=Exit(id,recipient,false);emit OriginalExitRequested(messageId,id,recipient);
    }
    function deliverExit(uint256 messageId) external {
        require(msg.sender==relay,"LOCAL_RELAY_ONLY");Exit storage e=exits[messageId];require(e.recipient!=address(0)&&!e.delivered,"UNKNOWN_OR_REPLAYED_EXIT");
        e.delivered=true;original.safeTransferFrom(address(this),e.recipient,rigs[e.id].circuitId);emit OriginalReturned(messageId,rigs[e.id].circuitId,e.recipient);
    }
}
/// @notice LOCAL message simulator. Real deployments must use the official authenticated bridge.
contract MockRigYieldInbox is IMiningSource {
    MockBEM public immutable bem;
    MockRigVoucher public immutable voucher;
    address public immutable relay;
    mapping(bytes32=>bool) public verified;
    mapping(bytes32=>uint256) public rate;
    mapping(bytes32=>uint256) public last;
    bool public broken;
    struct Message { uint256[] ids; uint256[] amounts; address[] recipients; uint64 time; bool delivered; }
    mapping(uint256=>Message) private messages;
    uint256 public nextMessage=1;
    event HarvestRequested(uint256 indexed messageId,uint256[] ids,uint256[] amounts);
    event BridgeDelivered(uint256 indexed messageId,uint256 total);
    constructor(address bem_,address voucher_,address relay_){bem=MockBEM(bem_);voucher=MockRigVoucher(voucher_);relay=relay_;}
    function minerKey(address collection,uint256 id) public pure returns(bytes32){return keccak256(abi.encodePacked(collection,id));}
    function originKey(address collection,uint256 id) external view returns(bytes32){require(collection==address(voucher),"WRONG_COLLECTION");(address source,,uint256 sourceId,)=voucher.rigs(id);require(source!=address(0),"UNKNOWN_ORIGIN");return keccak256(abi.encode(uint256(56),source,sourceId));}
    function migrateKey(uint256 oldId,uint256 nextId) external{require(msg.sender==relay,"LOCAL_RELAY_ONLY");(address a,,uint256 ai,)=voucher.rigs(oldId);(address b,,uint256 bi,)=voucher.rigs(nextId);require(a==b&&ai==bi,"DIFFERENT_ORIGIN");bytes32 old=minerKey(address(voucher),oldId);bytes32 next=minerKey(address(voucher),nextId);verified[next]=verified[old];rate[next]=rate[old];last[next]=last[old];verified[old]=false;rate[old]=0;}
    function configure(address collection,uint256 id,uint256 atomicPerDay,bool value) external{require(msg.sender==relay&&collection==address(voucher),"LOCAL_RELAY_ONLY");bytes32 key=minerKey(collection,id);verified[key]=value;rate[key]=atomicPerDay;if(last[key]==0)last[key]=block.timestamp;}
    function setBroken(bool value) external {require(msg.sender==relay,"LOCAL_RELAY_ONLY");broken=value;}
    function eligible(address collection,uint256 id) external view returns(bool){if(collection!=address(voucher))return false;(address source,,uint256 sourceId,)=voucher.rigs(id);return verified[minerKey(collection,id)]&&!voucher.leased(id)&&IERC721(source).ownerOf(sourceId)==address(voucher);}
    function pending(address,uint256) external pure returns(uint256){return 0;}
    function sourcePending(uint256 id) public view returns(uint256){bytes32 key=minerKey(address(voucher),id);return(block.timestamp-last[key])*rate[key]/1 days;}
    function claim(address collection,uint256 id) external view {require(!broken&&collection==address(voucher)&&voucher.ownerOf(id)==msg.sender&&!voucher.leased(id),"LOCAL_RIGHTS_OR_BRIDGE_FAULT");}
    function request(uint256[] calldata ids) external payable returns(uint256 messageId){
        require(!broken&&ids.length>0&&ids.length<=4&&msg.value==ids.length*0.0001 ether,"LOCAL_REQUEST_OR_FEE");
        messageId=nextMessage++;Message storage m=messages[messageId];m.time=uint64(block.timestamp);
        for(uint256 i;i<ids.length;++i){for(uint256 j;j<i;++j)require(ids[i]!=ids[j],"DUPLICATE_RIG");bytes32 key=minerKey(address(voucher),ids[i]);require(verified[key]&&!voucher.leased(ids[i]),"LOCAL_RIG_INELIGIBLE");uint256 value=sourcePending(ids[i]);require(value>0,"NO_SOURCE_BEM");last[key]=block.timestamp;m.ids.push(ids[i]);m.amounts.push(value);m.recipients.push(voucher.payeeAt(ids[i],block.timestamp));require(m.recipients[i]!=address(0),"NO_PAYEE");}
        emit HarvestRequested(messageId,m.ids,m.amounts);
    }
    function message(uint256 id) external view returns(uint256[] memory ids,uint256[] memory amounts,address[] memory recipients,uint64 time,bool delivered){Message storage m=messages[id];return(m.ids,m.amounts,m.recipients,m.time,m.delivered);}
    function deliver(uint256 id) external {require(msg.sender==relay&&!broken,"LOCAL_RELAY_ONLY_OR_UNAVAILABLE");Message storage m=messages[id];require(m.time>0&&!m.delivered,"UNKNOWN_OR_REPLAYED_MESSAGE");m.delivered=true;uint256 total;for(uint256 i;i<m.ids.length;++i){bem.mint(m.recipients[i],m.amounts[i]);total+=m.amounts[i];}emit BridgeDelivered(id,total);}
}
contract MockWOKB is ERC20 {
    constructor() ERC20("LOCAL Wrapped OKB","WOKB"){}
    function deposit() external payable {_mint(msg.sender,msg.value);}
    function withdraw(uint256 amount) external {_burn(msg.sender,amount);(bool ok,)=msg.sender.call{value:amount}("");require(ok,"NATIVE_REJECTED");}
}
