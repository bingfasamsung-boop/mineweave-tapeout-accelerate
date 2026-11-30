// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "MinerCustody.sol";

interface IRigVoucher is IERC721 {
    struct Term { uint64 start; uint64 end; uint128 yt; }
    function rigs(uint256 id) external view returns(address circuits,uint64 syncedAt,uint256 circuitId,uint256 power);
    function activeTerm(uint256 id) external view returns(bool active,Term memory term);
    function payeeAt(uint256 id,uint256 time) external view returns(address);
}
/// @notice Destination adapter. It NEVER pretends to mine BEM on X Layer.
/// Actual bridge-delivered BEM at each MinerVault is swept by that vault, then distributed.
/// Source eligibility is an explicit, short-lived attestor trust boundary, not a ZK proof.
contract XLayerRigAdapter is IMiningSource {
    IRigVoucher public immutable voucher;
    address public immutable tapeOut;
    address public immutable behemoth;
    address public immutable admissionSigner;
    bool public immutable termsSupported;
    uint256 public constant MAX_ADMISSION_LIFETIME=15 minutes;
    struct Admission { address sourceCollection; uint256 sourceTokenId; uint256 sourceBlock; uint64 until; }
    mapping(uint256=>Admission) public admissions;
    event SourceAdmission(uint256 indexed id,uint256 sourceBlock,uint64 until);
    constructor(address voucher_,address tapeOut_,address behemoth_,address signer_,bool termsSupported_) {
        require(voucher_.code.length>0&&tapeOut_!=address(0)&&signer_!=address(0),"INVALID_RIG_CONFIG");
        voucher=IRigVoucher(voucher_);tapeOut=tapeOut_;behemoth=behemoth_;admissionSigner=signer_;termsSupported=termsSupported_;
    }
    function admit(uint256 id,uint256 sourceBlock,uint64 until) external {
        require(msg.sender==admissionSigner&&sourceBlock>0&&sourceBlock>=admissions[id].sourceBlock&&until>block.timestamp&&until<=block.timestamp+MAX_ADMISSION_LIFETIME,"ADMISSION_AUTH_OR_FRESHNESS");
        (address collection,,uint256 tokenId,uint256 power)=voucher.rigs(id);
        require((collection==tapeOut||collection==behemoth)&&power>0,"NOT_OFFICIAL_RIG");
        admissions[id]=Admission(collection,tokenId,sourceBlock,until);emit SourceAdmission(id,sourceBlock,until);
    }
    function minerKey(address collection,uint256 id) public pure returns(bytes32){return keccak256(abi.encodePacked(collection,id));}
    function originKey(address collection,uint256 id) external view returns(bytes32){require(collection==address(voucher)&&admissions[id].sourceBlock>0,"UNKNOWN_ORIGIN");Admission memory a=admissions[id];return keccak256(abi.encode(uint256(56),a.sourceCollection,a.sourceTokenId));}
    function eligible(address collection,uint256 id) external view returns(bool){
        if(collection!=address(voucher))return false;
        (address source,uint64 syncedAt,uint256 sourceId,uint256 power)=voucher.rigs(id);
        Admission memory a=admissions[id];bool leased;
        require(a.sourceBlock==0||a.until>=block.timestamp,"SOURCE_PROOF_EXPIRED_RECHECK");
        if(termsSupported){try voucher.activeTerm(id) returns(bool active,IRigVoucher.Term memory){leased=active;}catch{return false;}}
        address owner=voucher.ownerOf(id);
        return !leased&&syncedAt>0&&power>0&&a.until>=block.timestamp&&a.sourceBlock>0&&a.sourceCollection==source&&a.sourceTokenId==sourceId&&voucher.payeeAt(id,block.timestamp)==owner;
    }
    function pending(address,uint256) external pure returns(uint256){return 0;} // BSC pending is not X Layer money.
    function claim(address collection,uint256 id) external view {
        require(collection==address(voucher)&&voucher.ownerOf(id)==msg.sender,"CURRENT_RIGHTS_VAULT_ONLY");
        if(termsSupported){(bool leased,)=voucher.activeTerm(id);require(!leased,"YIELD_RIGHTS_NOT_OWNED");}
        require(voucher.payeeAt(id,block.timestamp)==msg.sender,"YIELD_RIGHTS_NOT_OWNED");
        // Intentionally no cross-chain synchronous call and no mint.
    }
}
