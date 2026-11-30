// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import {HashratePool} from "hashpool/HashratePool.sol";
import {LegacyShareBridge} from "hashpool/LegacyShareBridge.sol";

interface IRigRights {
    function rigs(uint256 id) external view returns(address,uint64,uint256,uint256);
    function ownerOf(uint256 id) external view returns(address);
    function payeeAt(uint256 id, uint256 time) external view returns(address);
}
interface IRigAdmission {
    function voucher() external view returns(address);
    function admissionSigner() external view returns(address);
    function admissions(uint256) external view returns(address,uint256,uint256,uint64);
    function eligible(address,uint256) external view returns(bool);
}
interface IRigShares {
    function mining() external view returns(address);
    function bem() external view returns(address);
}

/// X Layer can verify the destination rights. The source-chain mining weight
/// and custody require a recent independent attestation referencing the same BSC block.
contract RigHashrateSource {
    IRigRights public constant voucher=IRigRights(0x9cfc959cd42B2e1d39a0d850c528210E818AE520);
    IRigAdmission public immutable admission;
    struct PowerProof { address collection; uint256 tokenId; uint256 power; uint256 sourceBlock; uint64 until; }
    mapping(uint256=>PowerProof) public proofs;
    event PowerVerified(uint256 indexed id,uint256 sourceBlock,uint256 power,uint64 until);
    error WrongBinding();
    error WrongProof();
    constructor(address adapter){
        if(block.chainid!=196 || IRigAdmission(adapter).voucher()!=address(voucher) || IRigAdmission(adapter).admissionSigner()==address(0)) revert WrongBinding();
        admission=IRigAdmission(adapter);
    }
    function confirmPower(uint256 id,uint256 verifiedPower,uint256 sourceBlock,uint64 until) external {
        (address origin,uint256 token,uint256 admittedBlock,uint64 validUntil)=admission.admissions(id);
        (address mapped,,uint256 mappedId,uint256 reported)=voucher.rigs(id);
        if(msg.sender!=admission.admissionSigner() || origin!=mapped || token!=mappedId || verifiedPower==0 ||
           verifiedPower!=reported || sourceBlock==0 || sourceBlock!=admittedBlock || until>validUntil ||
           until<=block.timestamp || sourceBlock<proofs[id].sourceBlock || !admission.eligible(address(voucher),id)) revert WrongProof();
        proofs[id]=PowerProof(origin,token,verifiedPower,sourceBlock,until);
        emit PowerVerified(id,sourceBlock,verifiedPower,until);
    }
    function inspect(address collection,uint256 id) external view returns(uint256 power,bool eligible,bool permanentLoss){
        if(collection!=address(voucher))revert WrongBinding();
        PowerProof memory p=proofs[id];
        (address origin,,uint256 token,uint256 reported)=voucher.rigs(id);
        (,,uint256 sourceBlock,)=admission.admissions(id);
        power=p.power;
        eligible=power>0 && p.until>=block.timestamp && p.sourceBlock==sourceBlock && p.collection==origin &&
            p.tokenId==token && power==reported && admission.eligible(collection,id);
        permanentLoss=false;
    }
    // Source BEM becomes available only once the bridge pays the actual holder on X Layer.
    function pending(address collection,uint256 id) external view returns(uint256){
        if(collection!=address(voucher) || voucher.ownerOf(id)==address(0))revert WrongBinding();
        return 0;
    }
    function harvest(address collection,uint256 id) external view {
        if(collection!=address(voucher) || voucher.ownerOf(id)!=msg.sender || voucher.payeeAt(id,block.timestamp)!=msg.sender)revert WrongBinding();
    }
}
contract RigHashratePool is HashratePool {
    address private constant BEM=0x60e62Efa9405d6873C5deaBD4E6CC91c25363952;
    LegacyShareBridge public immutable rigShareBridge;
    error WrongBinding();
    constructor(address ledger,address inspector,address proposer_,address approver_) HashratePool(BEM,inspector,proposer_,approver_){
        if(block.chainid!=196 || IRigShares(ledger).bem()!=BEM || address(RigHashrateSource(inspector).admission())!=IRigShares(ledger).mining()) revert WrongBinding();
        rigShareBridge=new LegacyShareBridge(ledger,inspector,address(this));
    }
    function configureShareBridge(address value) public override {
        if(value!=address(rigShareBridge))revert WrongBinding();
        rigShareBridge.bindPool(address(this));
        super.configureShareBridge(value);
    }
}
