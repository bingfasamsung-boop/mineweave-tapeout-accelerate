// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "../contracts/MinerCustody.sol";
import "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

interface IFirstoBatch {
    struct Batch {address maker;bytes32 merkleRoot;uint256 batchNonce;uint64 expiry;address payoutRecipient;uint16 feeBps;uint256 feeEpoch;uint16 schemaVersion;}
    struct Leaf {address maker;address collection;uint256 tokenId;uint128 price;address payoutRecipient;uint16 feeBps;uint256 feeEpoch;uint256 batchNonce;uint256 leafIndex;uint16 schemaVersion;}
    function paused() external view returns(bool);
    function defaultTakerFeeBps() external view returns(uint16);
    function feeEpoch() external view returns(uint256);
    function fillAsk(Batch calldata,Leaf calldata,bytes32[] calldata,bytes calldata,address) external payable;
}

interface IFirstoSigned {
    struct AskV1 { address maker; address collection; uint256 tokenId; uint256 nonce; uint128 price; uint64 expiry; address payoutRecipient; uint16 feeBps; uint16 schemaVersion; }
    struct AskV2 { address maker; address collection; uint256 tokenId; uint256 nonce; uint128 price; uint64 expiry; address payoutRecipient; uint16 feeBps; uint256 feeEpoch; uint16 schemaVersion; }
    function paused() external view returns(bool);
    function defaultTakerFeeBps() external view returns(uint16);
    function TAKER_FEE_BPS() external view returns(uint16);
    function feeBpsAtEpoch(uint256) external view returns(uint16);
    function SIGNED_ASK_SCHEMA_VERSION() external view returns(uint16);
    function isSignedAskNonceInvalidated(address,uint256) external view returns(bool);
    function fillSignedAsk(AskV1 calldata,bytes calldata,address) external payable;
    function fillSignedAsk(AskV2 calldata,bytes calldata,address) external payable;
}

/// @notice Immutable, typed Firsto signed-ask adapter. Never accepts arbitrary targets or calldata.
/// Each stored order fixes its seller, miner, price, fee, expiry, nonce and signature.
contract FirstoOrderBook is IWholeMarket, ReentrancyGuard {
    struct Ask { address maker; address collection; uint256 tokenId; uint256 nonce; uint128 price; uint64 expiry; address payoutRecipient; uint16 feeBps; uint256 feeEpoch; uint16 schemaVersion; }
    struct BatchData {bytes32 merkleRoot;uint256 leafIndex;bytes32[] proof;}
    address public immutable legacyExchange;
    address public immutable exchange;
    bytes32 public immutable legacyCodeHash;
    bytes32 public immutable exchangeCodeHash;
    address public immutable batchExchange;
    bytes32 public immutable batchCodeHash;
    address public immutable tapeOut;
    address public immutable behemoth;
    IMiningSource public immutable mining;
    uint256 public immutable sourceChainId;
    uint256 public nextListing=1;
    mapping(uint256=>Ask) private asks;
    mapping(uint256=>bytes) private signatures;
    mapping(uint256=>bool) public consumed;
    mapping(bytes32=>bool) public askConsumed;
    mapping(bytes32=>uint256) public registered;
    mapping(uint256=>bool) public isBatch;
    mapping(uint256=>BatchData) private batches;
    bytes32 private constant DOMAIN_TYPEHASH=keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant V1=keccak256("SignedAsk(address maker,address collection,uint256 tokenId,uint256 nonce,uint128 price,uint64 expiry,address payoutRecipient,uint16 feeBps,uint16 schemaVersion)");
    bytes32 private constant V2=keccak256("SignedAsk(address maker,address collection,uint256 tokenId,uint256 nonce,uint128 price,uint64 expiry,address payoutRecipient,uint16 feeBps,uint256 feeEpoch,uint16 schemaVersion)");
    bytes32 private constant BATCH_TYPEHASH=keccak256("BatchAsk(address maker,bytes32 merkleRoot,uint256 batchNonce,uint64 expiry,address payoutRecipient,uint16 feeBps,uint256 feeEpoch,uint16 schemaVersion)");
    bytes32 private constant LEAF_TYPEHASH=keccak256("AskLeaf(address maker,address collection,uint256 tokenId,uint128 price,address payoutRecipient,uint16 feeBps,uint256 feeEpoch,uint256 batchNonce,uint256 leafIndex,uint16 schemaVersion)");
    event OrderRegistered(uint256 indexed id,bytes32 indexed askHash,address indexed collection,uint256 tokenId,uint256 price,uint256 buyerCost);
    event OrderPurchased(uint256 indexed id,address indexed recipient);
    constructor(address legacy_,address exchange_,address batch_,address tapeOut_,address behemoth_,address mining_){
        require(legacy_.code.length>0&&exchange_.code.length>0&&batch_.code.length>0&&legacy_!=exchange_&&tapeOut_.code.length>0&&behemoth_.code.length>0&&mining_.code.length>0,"INVALID_FIRSTO_CONFIG");
        legacyExchange=legacy_;exchange=exchange_;legacyCodeHash=legacy_.codehash;exchangeCodeHash=exchange_.codehash;
        tapeOut=tapeOut_;behemoth=behemoth_;mining=IMiningSource(mining_);sourceChainId=block.chainid;
        batchExchange=batch_;batchCodeHash=batch_.codehash;
    }
    function order(uint256 id) external view returns(Ask memory,bytes memory){return(asks[id],signatures[id]);}
    function principal(uint256 id) external view returns(uint256){return asks[id].price;}
    function deadline(uint256 id) external view returns(uint64){return asks[id].expiry;}
    function batchData(uint256 id) external view returns(BatchData memory){return batches[id];}
    function orderDigest(uint256 id) public view returns(bytes32){return isBatch[id]?leafDigest(asks[id],batches[id].leafIndex):digest(asks[id]);}
    function leafDigest(Ask memory a,uint256 index) public pure returns(bytes32){return keccak256(bytes.concat(keccak256(abi.encode(LEAF_TYPEHASH,a.maker,a.collection,a.tokenId,a.price,a.payoutRecipient,a.feeBps,a.feeEpoch,a.nonce,index,a.schemaVersion))));}
    function batchDigest(Ask memory a,bytes32 root) public view returns(bytes32){bytes32 domain=keccak256(abi.encode(DOMAIN_TYPEHASH,keccak256("Firsto Circuit Batch Ask"),keccak256("1"),sourceChainId,batchExchange));return keccak256(abi.encodePacked(hex"1901",domain,keccak256(abi.encode(BATCH_TYPEHASH,a.maker,root,a.nonce,a.expiry,a.payoutRecipient,a.feeBps,a.feeEpoch,a.schemaVersion))));}
    function registerBatch(Ask calldata a,BatchData calldata b,bytes calldata signature) external nonReentrant returns(uint256 id){
        require(signature.length>0&&signature.length<=4096&&b.proof.length<=64&&_validBatch(a,b,signature),"FIRSTO_BATCH_NOT_VALID");bytes32 key=keccak256(abi.encode(a,b,signature));id=registered[key];if(id!=0)return id;
        id=nextListing++;asks[id]=a;signatures[id]=signature;batches[id]=b;isBatch[id]=true;registered[key]=id;emit OrderRegistered(id,leafDigest(a,b.leafIndex),a.collection,a.tokenId,a.price,_cost(a));
    }
    function _validBatch(Ask memory a,BatchData memory b,bytes memory signature) internal view returns(bool){
        if(block.chainid!=sourceChainId||a.schemaVersion!=1||a.feeEpoch==0||a.maker==address(0)||a.payoutRecipient==address(0)||a.price==0||a.expiry<=block.timestamp||a.feeBps>200||_cost(a)>type(uint96).max||(a.collection!=tapeOut&&a.collection!=behemoth)||batchExchange.codehash!=batchCodeHash||askConsumed[leafDigest(a,b.leafIndex)])return false;
        IFirstoBatch f=IFirstoBatch(batchExchange);if(f.paused()||f.defaultTakerFeeBps()!=a.feeBps||f.feeEpoch()!=a.feeEpoch)return false;
        IERC721 nft=IERC721(a.collection);if(nft.ownerOf(a.tokenId)!=a.maker||(nft.getApproved(a.tokenId)!=batchExchange&&!nft.isApprovedForAll(a.maker,batchExchange))||!mining.eligible(a.collection,a.tokenId))return false;
        return MerkleProof.verify(b.proof,b.merkleRoot,leafDigest(a,b.leafIndex))&&SignatureChecker.isValidSignatureNow(a.maker,batchDigest(a,b.merkleRoot),signature);
    }
    function digest(Ask memory a) public view returns(bytes32){
        require(a.schemaVersion==1||a.schemaVersion==2,"UNSUPPORTED_FIRSTO_SCHEMA");
        bytes32 domain=keccak256(abi.encode(DOMAIN_TYPEHASH,keccak256("Firsto Circuit Signed Ask"),a.schemaVersion==1?keccak256("1"):keccak256("2"),sourceChainId,a.schemaVersion==1?legacyExchange:exchange));
        bytes32 value=a.schemaVersion==1?keccak256(abi.encode(V1,a.maker,a.collection,a.tokenId,a.nonce,a.price,a.expiry,a.payoutRecipient,a.feeBps,a.schemaVersion)):keccak256(abi.encode(V2,a.maker,a.collection,a.tokenId,a.nonce,a.price,a.expiry,a.payoutRecipient,a.feeBps,a.feeEpoch,a.schemaVersion));
        return keccak256(abi.encodePacked(hex"1901",domain,value));
    }
    function register(Ask calldata a,bytes calldata signature) external nonReentrant returns(uint256 id){
        require(signature.length>0&&signature.length<=4096&&_valid(a,signature),"FIRSTO_ORDER_NOT_VALID");
        bytes32 key=keccak256(abi.encode(a,signature));id=registered[key];if(id!=0)return id;
        id=nextListing++;asks[id]=a;signatures[id]=signature;registered[key]=id;
        emit OrderRegistered(id,digest(a),a.collection,a.tokenId,a.price,_cost(a));
    }
    function _cost(Ask memory a) internal pure returns(uint256){return uint256(a.price)+uint256(a.price)*a.feeBps/10000;}
    function _valid(Ask memory a,bytes memory signature) internal view returns(bool){
        if(block.chainid!=sourceChainId||(a.schemaVersion!=1&&a.schemaVersion!=2)||(a.schemaVersion==1&&a.feeEpoch!=0)||(a.schemaVersion==2&&a.feeEpoch==0)||a.maker==address(0)||a.payoutRecipient==address(0)||a.price==0||a.expiry<=block.timestamp||a.feeBps>200||_cost(a)>type(uint96).max||(a.collection!=tapeOut&&a.collection!=behemoth))return false;
        address venue=a.schemaVersion==1?legacyExchange:exchange;
        if(venue.codehash!=(a.schemaVersion==1?legacyCodeHash:exchangeCodeHash))return false;
        IFirstoSigned f=IFirstoSigned(venue);
        if(f.paused()||f.SIGNED_ASK_SCHEMA_VERSION()!=a.schemaVersion||f.isSignedAskNonceInvalidated(a.maker,a.nonce))return false;
        if(askConsumed[digest(a)]||(a.schemaVersion==1?f.TAKER_FEE_BPS():f.feeBpsAtEpoch(a.feeEpoch))!=a.feeBps)return false;
        IERC721 nft=IERC721(a.collection);
        if(nft.ownerOf(a.tokenId)!=a.maker||(nft.getApproved(a.tokenId)!=venue&&!nft.isApprovedForAll(a.maker,venue))||!mining.eligible(a.collection,a.tokenId))return false;
        return SignatureChecker.isValidSignatureNow(a.maker,digest(a),signature);
    }
    function listingView(uint256 id) public view returns(address seller,address collection,uint256 tokenId,uint96 price,uint16 feeBps,bool valid){
        Ask memory a=asks[id];seller=a.maker;collection=a.collection;tokenId=a.tokenId;price=uint96(_cost(a));feeBps=a.feeBps;
        if(a.maker==address(0)||consumed[id])return(seller,collection,tokenId,price,feeBps,false);
        valid=isBatch[id]?_validBatch(a,batches[id],signatures[id]):_valid(a,signatures[id]);
    }
    function buy(uint256 id,uint96 expectedPrice) external payable nonReentrant {
        (,address collection,uint256 tokenId,uint96 cost,,bool valid)=listingView(id);
        require(valid&&cost==expectedPrice&&msg.value==cost,"FIRSTO_EXACT_ORDER_REQUIRED");consumed[id]=true;askConsumed[orderDigest(id)]=true;
        Ask memory a=asks[id];bytes memory sig=signatures[id];
        if(isBatch[id]){BatchData memory b=batches[id];IFirstoBatch(batchExchange).fillAsk{value:cost}(IFirstoBatch.Batch(a.maker,b.merkleRoot,a.nonce,a.expiry,a.payoutRecipient,a.feeBps,a.feeEpoch,a.schemaVersion),IFirstoBatch.Leaf(a.maker,a.collection,a.tokenId,a.price,a.payoutRecipient,a.feeBps,a.feeEpoch,a.nonce,b.leafIndex,a.schemaVersion),b.proof,sig,msg.sender);}
        else if(a.schemaVersion==1)IFirstoSigned(legacyExchange).fillSignedAsk{value:cost}(IFirstoSigned.AskV1(a.maker,a.collection,a.tokenId,a.nonce,a.price,a.expiry,a.payoutRecipient,a.feeBps,a.schemaVersion),sig,msg.sender);
        else IFirstoSigned(exchange).fillSignedAsk{value:cost}(IFirstoSigned.AskV2(a.maker,a.collection,a.tokenId,a.nonce,a.price,a.expiry,a.payoutRecipient,a.feeBps,a.feeEpoch,a.schemaVersion),sig,msg.sender);
        require(IERC721(collection).ownerOf(tokenId)==msg.sender,"FIRSTO_NFT_NOT_RECEIVED");emit OrderPurchased(id,msg.sender);
    }
}
