// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "MinerCustody.sol";

/// @notice Two immutable, distinct actors: platform proposes; approver verifies and executes.
/// No legacy one-signer transfer, owner rotation, arbitrary call, BEM withdrawal or share mutation.
/// An evacuation recipient is chosen in the proposal, not by a mutable global destination setter.
contract DualMinerRescueController is ReentrancyGuard {
    uint256 public constant PROPOSAL_TTL = 1 days;
    address public immutable platform;
    address public immutable approver;
    VaultFactory public immutable factory;
    enum Action { MoveVault, Evacuate, Restore, Equivalent }
    enum Status { None, Pending, Executed, Cancelled, Rejected, Expired }
    struct Asset { address collection; uint256 tokenId; }
    struct Proposal {
        uint256 series;
        Action action;
        address from;
        address destination;
        address collection;
        uint256 tokenId;
        address expectedVault;
        address expectedExternal;
        bytes32 reason;
        uint64 expiresAt;
        bool wasRescued;
        Status status;
        bytes32 digest;
    }
    uint256 public nextProposal = 1;
    mapping(uint256 => Asset) public assets;
    mapping(uint256 => address) public custodian;
    mapping(uint256 => bool) public rescued;
    mapping(uint256 => address) public externalOwner;
    mapping(uint256 => bool) public everEvacuated;
    mapping(uint256 => mapping(address => bool)) public isRecoveryOwner;
    mapping(uint256 => Proposal) public proposals;
    mapping(uint256 => uint256) public pendingProposal;
    mapping(uint256 => address[]) private custodyHistory;
    event Registered(uint256 indexed series, address vault);
    event EmergencyProposed(uint256 indexed proposal, uint256 indexed series, uint8 action,
        address from, address destination, address collection, uint256 tokenId,
        bytes32 reason, bytes32 digest, uint64 expiresAt);
    event EmergencyProposalClosed(uint256 indexed proposal, uint256 indexed series, uint8 status);
    event EmergencyConfirmed(uint256 indexed proposal, uint256 indexed series, address indexed signer, bytes32 digest);
    event EmergencyMoved(uint256 indexed series, address oldVault, address newVault, bytes32 reason);
    event DisasterEvacuated(uint256 indexed series, address from, address recoverySafe, bytes32 reason);
    event EquivalentRightsRestored(uint256 indexed series,address newVault,address collection,uint256 tokenId);

    constructor(address platform_, address factory_, address approver_) {
        require(platform_!=address(0) && approver_!=address(0) && approver_!=platform_ && factory_.code.length>0,"DISTINCT_FIXED_SIGNERS_REQUIRED");
        require(VaultFactory(factory_).platform()==platform_,"FACTORY_PLATFORM_MISMATCH");
        platform=platform_; approver=approver_; factory=VaultFactory(factory_);
    }
    function register(uint256 series,address vault) external {
        require(msg.sender==factory.ledger() && custodian[series]==address(0) && factory.created(vault),"BAD_REGISTER");
        MinerVault v=MinerVault(vault);
        require(v.series()==series && v.ledger()==msg.sender && v.controller()==address(this)
            && v.collection().ownerOf(v.tokenId())==vault && v.collection().getApproved(v.tokenId())==address(this),"CUSTODY_PROOF");
        assets[series]=Asset(address(v.collection()),v.tokenId());
        custodian[series]=vault; custodyHistory[series].push(vault); emit Registered(series,vault);
    }
    function proposeRescue(uint256 series,bytes32 reason) external nonReentrant returns(uint256) {
        Asset memory a=assets[series]; return _propose(series,Action.MoveVault,address(0),a.collection,a.tokenId,reason);
    }
    function proposeEvacuation(uint256 series,address destination,bytes32 reason) external nonReentrant returns(uint256) {
        require(destination!=address(0) && destination!=address(this) && destination!=custodian[series],"RECIPIENT_REQUIRED");
        Asset memory a=assets[series]; return _propose(series,Action.Evacuate,destination,a.collection,a.tokenId,reason);
    }
    function proposeRestore(uint256 series,bytes32 reason) external nonReentrant returns(uint256) {
        Asset memory a=assets[series]; return _propose(series,Action.Restore,address(0),a.collection,a.tokenId,reason);
    }
    function proposeEquivalentRestoration(uint256 series,address collection,uint256 tokenId,bytes32 reason) external nonReentrant returns(uint256) {
        return _propose(series,Action.Equivalent,address(0),collection,tokenId,reason);
    }
    function _propose(uint256 series,Action action,address destination,address collection,uint256 tokenId,bytes32 reason) private returns(uint256 id) {
        require(msg.sender==platform && reason!=bytes32(0),"PROPOSER_ONLY");
        address vault=custodian[series]; address externalAddress=externalOwner[series];
        require(vault!=address(0) && pendingProposal[series]==0,"UNKNOWN_OR_PENDING_SERIES");
        bool restore=action==Action.Restore || action==Action.Equivalent;
        require(restore ? externalAddress!=address(0) : externalAddress==address(0),"WRONG_CUSTODY_PHASE");
        address from=restore ? externalAddress : vault;
        require(collection.code.length>0 && IERC721(collection).ownerOf(tokenId)==from,"CUSTODY_LOST");
        id=nextProposal++; uint64 expiresAt=uint64(block.timestamp+PROPOSAL_TTL);
        bytes32 digest=keccak256(abi.encode(block.chainid,address(this),id,series,action,from,destination,
            collection,tokenId,vault,externalAddress,reason,expiresAt));
        proposals[id]=Proposal(series,action,from,destination,collection,tokenId,vault,externalAddress,
            reason,expiresAt,rescued[series],Status.Pending,digest);
        pendingProposal[series]=id; rescued[series]=true; // quarantine immediately; no NFT moves yet
        emit EmergencyProposed(id,series,uint8(action),from,destination,collection,tokenId,reason,digest,expiresAt);
    }
    /// @notice The second actor's on-chain confirmation executes this exact frozen proposal atomically.
    function confirm(uint256 id,bytes32 expectedDigest) external nonReentrant returns(address next) {
        require(msg.sender==approver,"APPROVER_ONLY");
        Proposal memory p=proposals[id];
        require(p.status==Status.Pending && pendingProposal[p.series]==id && block.timestamp<=p.expiresAt,"NOT_PENDING_OR_EXPIRED");
        require(expectedDigest==p.digest,"PROPOSAL_DIGEST_MISMATCH");
        require(custodian[p.series]==p.expectedVault && externalOwner[p.series]==p.expectedExternal
            && IERC721(p.collection).ownerOf(p.tokenId)==p.from,"CUSTODY_CHANGED");
        proposals[id].status=Status.Executed; delete pendingProposal[p.series];
        IERC721 nft=IERC721(p.collection);
        if(p.action==Action.Evacuate){
            nft.safeTransferFrom(p.from,p.destination,p.tokenId);
            require(nft.ownerOf(p.tokenId)==p.destination,"EVACUATION_PROOF");
            externalOwner[p.series]=p.destination; everEvacuated[p.series]=true;
            isRecoveryOwner[p.series][p.destination]=true; next=p.destination;
            emit DisasterEvacuated(p.series,p.from,p.destination,p.reason);
        } else {
            next=factory.create(p.collection,p.tokenId,p.series);
            nft.safeTransferFrom(p.from,next,p.tokenId);
            require(nft.ownerOf(p.tokenId)==next && nft.getApproved(p.tokenId)==address(this),"RESCUE_PROOF");
            if(p.action==Action.Equivalent){
                // Same logical origin and uniqueness are validated by the ledger, atomically.
                IRebindLedger(factory.ledger()).rebindCustody(p.series,next);
                assets[p.series]=Asset(p.collection,p.tokenId);
                emit EquivalentRightsRestored(p.series,next,p.collection,p.tokenId);
            }
            custodian[p.series]=next; custodyHistory[p.series].push(next); externalOwner[p.series]=address(0);
            emit EmergencyMoved(p.series,p.from,next,p.reason);
        }
        emit EmergencyConfirmed(id,p.series,msg.sender,p.digest);
    }
    function cancel(uint256 id) external nonReentrant { require(msg.sender==platform,"PROPOSER_ONLY"); _close(id,Status.Cancelled); }
    function rejectProposal(uint256 id) external nonReentrant { require(msg.sender==approver,"APPROVER_ONLY"); _close(id,Status.Rejected); }
    function expire(uint256 id) external nonReentrant { require(block.timestamp>proposals[id].expiresAt,"NOT_EXPIRED"); _close(id,Status.Expired); }
    function _close(uint256 id,Status status) private {
        Proposal storage p=proposals[id]; require(p.status==Status.Pending && pendingProposal[p.series]==id,"NOT_PENDING");
        p.status=status; delete pendingProposal[p.series]; rescued[p.series]=p.wasRescued;
        emit EmergencyProposalClosed(id,p.series,uint8(status));
    }
    function resume(uint256 series) external nonReentrant {
        require(msg.sender==platform && rescued[series] && pendingProposal[series]==0 && externalOwner[series]==address(0),"NOT_READY_TO_RESUME");
        Asset memory a=assets[series]; address vault=custodian[series]; IERC721 nft=IERC721(a.collection);
        require(nft.ownerOf(a.tokenId)==vault && nft.getApproved(a.tokenId)==address(this)
            && IMiningSource(factory.mining()).eligible(a.collection,a.tokenId),"RESUME_CHECK");
        rescued[series]=false;
    }
    function history(uint256 series) external view returns(address[] memory) { return custodyHistory[series]; }
}
