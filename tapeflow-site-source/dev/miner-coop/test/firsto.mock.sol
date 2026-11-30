// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "../firsto/FirstoOrderBook.sol";
import "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
contract MockFirstoSigned is EIP712, IFirstoSigned {
    uint16 public immutable override SIGNED_ASK_SCHEMA_VERSION;
    bool public override paused;
    uint16 public override defaultTakerFeeBps=100;
    function TAKER_FEE_BPS() external view override returns(uint16){return defaultTakerFeeBps;}
    uint256 public feeEpoch=1;
    uint8 public fault;
    mapping(address=>mapping(uint256=>bool)) public override isSignedAskNonceInvalidated;
    constructor(uint16 version) EIP712("Firsto Circuit Signed Ask",version==1?"1":"2"){SIGNED_ASK_SCHEMA_VERSION=version;}
    function feeBpsAtEpoch(uint256 epoch) external view override returns(uint16){return epoch==feeEpoch?defaultTakerFeeBps:0;}
    function setPaused(bool b) external {paused=b;}
    function setFee(uint16 b) external {defaultTakerFeeBps=b;feeEpoch++;}
    function setFault(uint8 v) external {fault=v;}
    function cancel(uint256 nonce) external {isSignedAskNonceInvalidated[msg.sender][nonce]=true;}
    function fillSignedAsk(AskV1 calldata a,bytes calldata sig,address recipient) external payable override{
        require(SIGNED_ASK_SCHEMA_VERSION==1,"VERSION");bytes32 h=keccak256(abi.encode(keccak256("SignedAsk(address maker,address collection,uint256 tokenId,uint256 nonce,uint128 price,uint64 expiry,address payoutRecipient,uint16 feeBps,uint16 schemaVersion)"),a.maker,a.collection,a.tokenId,a.nonce,a.price,a.expiry,a.payoutRecipient,a.feeBps,a.schemaVersion));
        _fill(a.maker,a.collection,a.tokenId,a.nonce,a.price,a.expiry,a.payoutRecipient,a.feeBps,h,sig,recipient);
    }
    function fillSignedAsk(AskV2 calldata a,bytes calldata sig,address recipient) external payable override{
        require(SIGNED_ASK_SCHEMA_VERSION==2&&a.feeEpoch==feeEpoch,"VERSION_EPOCH");bytes32 h=keccak256(abi.encode(keccak256("SignedAsk(address maker,address collection,uint256 tokenId,uint256 nonce,uint128 price,uint64 expiry,address payoutRecipient,uint16 feeBps,uint256 feeEpoch,uint16 schemaVersion)"),a.maker,a.collection,a.tokenId,a.nonce,a.price,a.expiry,a.payoutRecipient,a.feeBps,a.feeEpoch,a.schemaVersion));
        _fill(a.maker,a.collection,a.tokenId,a.nonce,a.price,a.expiry,a.payoutRecipient,a.feeBps,h,sig,recipient);
    }
    function _fill(address maker,address collection,uint256 id,uint256 nonce,uint128 price,uint64 expiry,address payout,uint16 fee,bytes32 h,bytes memory sig,address recipient) internal{
        require(!paused&&fault!=1&&!isSignedAskNonceInvalidated[maker][nonce]&&expiry>block.timestamp&&fee==defaultTakerFeeBps&&msg.value==uint256(price)+uint256(price)*fee/10000&&SignatureChecker.isValidSignatureNow(maker,_hashTypedDataV4(h),sig),"FIRSTO_FILL_REJECTED");
        isSignedAskNonceInvalidated[maker][nonce]=true;
        if(fault!=2)IERC721(collection).safeTransferFrom(maker,recipient,id);
        (bool ok,)=payout.call{value:price}("");require(ok,"PAYOUT_REJECTED");
    }
}
contract MockFirstoBatch is EIP712,IFirstoBatch {
    bool public override paused;
    uint16 public override defaultTakerFeeBps=100;
    uint256 public override feeEpoch=1;
    mapping(bytes32=>bool) public invalid;
    constructor() EIP712("Firsto Circuit Batch Ask","1"){}
    function cancelLeaf(bytes32 leaf) external{invalid[leaf]=true;}
    function fillAsk(Batch calldata b,Leaf calldata l,bytes32[] calldata proof,bytes calldata sig,address recipient) external payable override{
        bytes32 leaf=keccak256(bytes.concat(keccak256(abi.encode(keccak256("AskLeaf(address maker,address collection,uint256 tokenId,uint128 price,address payoutRecipient,uint16 feeBps,uint256 feeEpoch,uint256 batchNonce,uint256 leafIndex,uint16 schemaVersion)"),l.maker,l.collection,l.tokenId,l.price,l.payoutRecipient,l.feeBps,l.feeEpoch,l.batchNonce,l.leafIndex,l.schemaVersion))));
        bytes32 digest=_hashTypedDataV4(keccak256(abi.encode(keccak256("BatchAsk(address maker,bytes32 merkleRoot,uint256 batchNonce,uint64 expiry,address payoutRecipient,uint16 feeBps,uint256 feeEpoch,uint16 schemaVersion)"),b.maker,b.merkleRoot,b.batchNonce,b.expiry,b.payoutRecipient,b.feeBps,b.feeEpoch,b.schemaVersion)));
        require(!invalid[leaf]&&!paused&&b.expiry>block.timestamp&&b.maker==l.maker&&b.payoutRecipient==l.payoutRecipient&&b.batchNonce==l.batchNonce&&l.feeBps==b.feeBps&&l.feeEpoch==b.feeEpoch&&b.feeEpoch==feeEpoch&&b.feeBps==defaultTakerFeeBps&&l.schemaVersion==1&&b.schemaVersion==1&&msg.value==uint256(l.price)+uint256(l.price)*l.feeBps/10000&&MerkleProof.verify(proof,b.merkleRoot,leaf)&&SignatureChecker.isValidSignatureNow(b.maker,digest,sig),"BATCH_NOT_VALID");
        invalid[leaf]=true;IERC721(l.collection).safeTransferFrom(l.maker,recipient,l.tokenId);(bool ok,)=b.payoutRecipient.call{value:l.price}("");require(ok,"PAYOUT_FAILED");
    }
}
