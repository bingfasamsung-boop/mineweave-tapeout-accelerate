// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IBscPoolSafetyRoot {
    function safetyPause(bool value) external;
    function safetyCheckpoint() external;
    function safetyCheckInventory(uint256 id) external view;
    function safetyState() external view returns(bytes32 state,uint256 inventoryEnd);
    function safetyLossContext(uint256 inventory) external view returns(bytes32);
    function safetyStartLoss(uint256 inventory,bytes32 expectedContext) external;
    function safetyRescueContext(uint256 inventory,address destination) external view returns(bytes32);
    function safetyEvacuate(uint256 inventory,address destination,bytes32 context) external;
}

/// @notice Immutable, noncustodial two-controller safety work. No arbitrary calls, upgrades,
/// token approvals, H minting, income allocation, withdrawal or mutable actor addresses.
/// A controller may stop activity alone; starting it again requires BOTH fixed actors and
/// a bounded full-inventory check. Source changes after a check remain an upstream risk.
contract BscPoolSafetyController is ReentrancyGuard {
    address public constant PROPOSER=0x382e86E61b8C3aD6c32b8EEfdF81C5E9819703e6;
    address public constant APPROVER=address(bytes20(hex"16d2869103597df844f3704a32c6600658de1b59"));
    uint256 public constant MAX_SCAN_BATCH=16;
    uint256 public constant SCAN_MAX_AGE=5 minutes;
    IBscPoolSafetyRoot public immutable pool;
    uint256 public generation;
    uint256 public nextProposal;
    uint256 public liveProposal;
    struct Scan { bytes32 state; uint256 end; uint256 cursor; uint256 generation; uint256 startedAt; uint256 completedAt; }
    Scan public resumeScan;
    struct Proposal { uint8 action; uint256 inventory; bytes32 context; bytes32 reason; uint256 generation; uint256 deadline; bytes32 digest; bool closed; }
    mapping(uint256=>Proposal) public proposals;
    mapping(uint256=>address) public rescueDestination;
    event SafetyPaused(address indexed actor,uint256 indexed generation);
    event ResumeScanStarted(uint256 indexed generation,bytes32 state,uint256 inventoryEnd);
    event ResumeScanProgress(uint256 indexed generation,uint256 cursor,uint256 inventoryEnd,uint256 completedAt);
    event SafetyProposed(uint256 indexed id,uint8 action,uint256 inventory,bytes32 context,bytes32 reason,uint256 deadline,bytes32 digest);
    event SafetyCancelled(uint256 indexed id,address indexed actor);
    event SafetyConfirmed(uint256 indexed id,bytes32 digest);
    error FixedControllerOnly(); error ProposerOnly(); error ApproverOnly(); error BadSafetyTerms(); error StaleSafetyWork(); error InvalidSafetyProposal();
    constructor(address pool_) { require((block.chainid==56||block.chainid==31337)&&pool_!=address(0),BadSafetyTerms()); pool=IBscPoolSafetyRoot(pool_); }
    function _stop() private { pool.safetyPause(true);++generation;emit SafetyPaused(msg.sender,generation); }
    function pause() external nonReentrant { require(msg.sender==PROPOSER||msg.sender==APPROVER,FixedControllerOnly());_stop(); }
    function beginResumeScan() external nonReentrant {
        require(msg.sender==PROPOSER,ProposerOnly());_stop();
        (bytes32 state,uint256 end)=pool.safetyState();require(end>0,BadSafetyTerms());
        resumeScan=Scan(state,end,1,generation,block.timestamp,end==1?block.timestamp:0);emit ResumeScanStarted(generation,state,end);
    }
    function _validScan(bool completed) private view {
        Scan storage s=resumeScan;(bytes32 state,uint256 end)=pool.safetyState();
        require(s.state!=bytes32(0)&&s.state==state&&s.end==end&&s.generation==generation&&block.timestamp<=s.startedAt+SCAN_MAX_AGE,StaleSafetyWork());
        if(completed)require(s.cursor==s.end&&s.completedAt>0&&block.timestamp<=s.completedAt+SCAN_MAX_AGE,StaleSafetyWork());
    }
    function scanResume(uint256 maximum) external nonReentrant {
        require(maximum>0&&maximum<=MAX_SCAN_BATCH,BadSafetyTerms());_validScan(false);Scan storage s=resumeScan;
        require(s.cursor<s.end,StaleSafetyWork());pool.safetyCheckpoint();
        uint256 end=s.cursor+maximum;if(end>s.end)end=s.end;
        for(uint256 id=s.cursor;id<end;++id)pool.safetyCheckInventory(id);
        s.cursor=end;if(end==s.end)s.completedAt=block.timestamp;
        emit ResumeScanProgress(generation,end,s.end,s.completedAt);
    }
    function _propose(uint8 action,uint256 inventory,bytes32 context,bytes32 reason,uint256 deadline) private returns(uint256 id) {
        require(reason!=bytes32(0)&&deadline>block.timestamp&&deadline<=block.timestamp+1 days,BadSafetyTerms());
        if(liveProposal!=0){Proposal storage old=proposals[liveProposal];require(old.closed||block.timestamp>old.deadline||old.generation!=generation,InvalidSafetyProposal());}
        id=++nextProposal;bytes32 digest=keccak256(abi.encode(block.chainid,address(this),address(pool),id,action,inventory,context,reason,generation,deadline));
        proposals[id]=Proposal(action,inventory,context,reason,generation,deadline,digest,false);liveProposal=id;
        emit SafetyProposed(id,action,inventory,context,reason,deadline,digest);
    }
    function proposeResume(bytes32 reason,uint256 deadline) external nonReentrant returns(uint256) {
        require(msg.sender==PROPOSER,ProposerOnly());_validScan(true);return _propose(0,0,resumeScan.state,reason,deadline);
    }
    function proposeLoss(uint256 inventory,bytes32 reason,uint256 deadline) external nonReentrant returns(uint256) {
        require(msg.sender==PROPOSER,ProposerOnly());_stop();return _propose(1,inventory,pool.safetyLossContext(inventory),reason,deadline);
    }
    function proposeRescue(uint256 inventory,address destination,bytes32 reason,uint256 deadline) external nonReentrant returns(uint256 id) {
        require(msg.sender==PROPOSER,ProposerOnly());_stop();id=_propose(2,inventory,pool.safetyRescueContext(inventory,destination),reason,deadline);rescueDestination[id]=destination;
    }
    function cancel(uint256 id) external nonReentrant {
        require(msg.sender==PROPOSER||msg.sender==APPROVER,FixedControllerOnly());Proposal storage p=proposals[id];
        require(p.digest!=bytes32(0)&&!p.closed,InvalidSafetyProposal());p.closed=true;if(liveProposal==id)liveProposal=0;emit SafetyCancelled(id,msg.sender);
    }
    function confirm(uint256 id,bytes32 digest) external nonReentrant {
        require(msg.sender==APPROVER,ApproverOnly());Proposal storage p=proposals[id];
        require(id==liveProposal&&p.digest!=bytes32(0)&&p.digest==digest&&!p.closed&&p.generation==generation&&block.timestamp<=p.deadline,InvalidSafetyProposal());
        p.closed=true;liveProposal=0;
        if(p.action==0){_validScan(true);require(p.context==resumeScan.state,StaleSafetyWork());pool.safetyCheckpoint();pool.safetyPause(false);}
        else if(p.action==1){require(pool.safetyLossContext(p.inventory)==p.context,StaleSafetyWork());pool.safetyStartLoss(p.inventory,p.context);++generation;}
        else {address destination=rescueDestination[id];require(p.action==2&&pool.safetyRescueContext(p.inventory,destination)==p.context,StaleSafetyWork());pool.safetyEvacuate(p.inventory,destination,p.context);++generation;}
        emit SafetyConfirmed(id,digest);
    }
}
