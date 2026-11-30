// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "firsto/FirstoOrderBook.sol";

/// Receives an exact, signed Firsto order and exposes the existing whole-market ABI.
/// Both current and previous batch venues are explicit, immutable X Layer venues.
contract XLayerFirstoOrderBook is IWholeMarket, ReentrancyGuard {
    struct Ask { address maker; address collection; uint256 tokenId; uint256 nonce; uint128 price; uint64 expiry; address payoutRecipient; uint16 feeBps; uint256 feeEpoch; uint16 schemaVersion; }
    struct BatchData { bytes32 merkleRoot; uint256 leafIndex; bytes32[] proof; }
    address public constant SIGNED = 0x55E48ac091223D65f1e02E5BFec5E5D7b33401C2;
    address public constant BATCH = 0xA6F35d13b6E899770C94F11A0Ab8AFb0dD69188f;
    address public constant PREVIOUS_BATCH = 0x2811E23C93197f7Fc8e8b8df5B43e91579aBbDE2;
    address public immutable collection;
    IMiningSource public immutable mining;
    bytes32 public immutable signedCodeHash;
    bytes32 public immutable batchCodeHash;
    bytes32 public immutable previousBatchCodeHash;
    uint256 public nextListing = 1;
    mapping(uint256 => Ask) private asks;
    mapping(uint256 => BatchData) private batches;
    mapping(uint256 => bytes) private signatures;
    mapping(uint256 => address) public venue;
    mapping(uint256 => bool) public consumed;
    mapping(bytes32 => uint256) public registered;
    mapping(bytes32 => bool) public askConsumed;
    bytes32 private constant DOMAIN = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant SIGNED_TYPE = keccak256("SignedAsk(address maker,address collection,uint256 tokenId,uint256 nonce,uint128 price,uint64 expiry,address payoutRecipient,uint16 feeBps,uint256 feeEpoch,uint16 schemaVersion)");
    bytes32 private constant BATCH_TYPE = keccak256("BatchAsk(address maker,bytes32 merkleRoot,uint256 batchNonce,uint64 expiry,address payoutRecipient,uint16 feeBps,uint256 feeEpoch,uint16 schemaVersion)");
    bytes32 private constant LEAF_TYPE = keccak256("AskLeaf(address maker,address collection,uint256 tokenId,uint128 price,address payoutRecipient,uint16 feeBps,uint256 feeEpoch,uint256 batchNonce,uint256 leafIndex,uint16 schemaVersion)");
    event OrderRegistered(uint256 indexed id, bytes32 indexed askHash, address indexed collection, uint256 tokenId);
    event OrderPurchased(uint256 indexed id, address indexed recipient);

    constructor(address collection_, address mining_) {
        require(block.chainid == 196 && (collection_ == 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6 || collection_ == 0x9cfc959cd42B2e1d39a0d850c528210E818AE520), "XLAYER_COLLECTION");
        require(collection_.code.length > 0 && mining_.code.length > 0 && SIGNED.code.length > 0 && BATCH.code.length > 0 && PREVIOUS_BATCH.code.length > 0, "SOURCE_CODE");
        collection = collection_; mining = IMiningSource(mining_);
        signedCodeHash = SIGNED.codehash; batchCodeHash = BATCH.codehash; previousBatchCodeHash = PREVIOUS_BATCH.codehash;
    }
    function principal(uint256 id) external view returns (uint256) { return asks[id].price; }
    function deadline(uint256 id) external view returns (uint64) { return asks[id].expiry; }
    function order(uint256 id) external view returns (Ask memory, bytes memory) { return (asks[id], signatures[id]); }
    function batchData(uint256 id) external view returns (BatchData memory) { return batches[id]; }
    function _domain(string memory name, string memory version, address target) private pure returns (bytes32) {
        return keccak256(abi.encode(DOMAIN, keccak256(bytes(name)), keccak256(bytes(version)), uint256(196), target));
    }
    function leafDigest(Ask memory a, uint256 index) public pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(LEAF_TYPE,a.maker,a.collection,a.tokenId,a.price,a.payoutRecipient,a.feeBps,a.feeEpoch,a.nonce,index,a.schemaVersion))));
    }
    function digest(Ask memory a) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(hex"1901", _domain("Firsto Circuit Signed Ask","2",SIGNED), keccak256(abi.encode(SIGNED_TYPE,a.maker,a.collection,a.tokenId,a.nonce,a.price,a.expiry,a.payoutRecipient,a.feeBps,a.feeEpoch,a.schemaVersion))));
    }
    function batchDigest(Ask memory a, bytes32 root, address target) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(hex"1901", _domain("Firsto Circuit Batch Ask","1",target), keccak256(abi.encode(BATCH_TYPE,a.maker,root,a.nonce,a.expiry,a.payoutRecipient,a.feeBps,a.feeEpoch,a.schemaVersion))));
    }
    function orderDigest(uint256 id) public view returns (bytes32) {
        return venue[id] == SIGNED ? digest(asks[id]) : leafDigest(asks[id],batches[id].leafIndex);
    }
    function _cost(Ask memory a) private pure returns (uint256) { return uint256(a.price) + uint256(a.price)*a.feeBps/10000; }
    function _valid(Ask memory a, BatchData memory b, bytes memory sig, address target) private view returns (bool) {
        if (block.chainid != 196 || a.collection != collection || a.maker == address(0) || a.payoutRecipient == address(0) || a.price == 0 || a.expiry <= block.timestamp || a.feeBps > 200 || a.feeEpoch == 0 || _cost(a) > type(uint96).max || sig.length == 0 || sig.length > 4096 || b.proof.length > 64) return false;
        IERC721 nft = IERC721(collection);
        if (nft.ownerOf(a.tokenId) != a.maker || (nft.getApproved(a.tokenId) != target && !nft.isApprovedForAll(a.maker,target)) || !mining.eligible(collection,a.tokenId)) return false;
        if (target == SIGNED) {
            IFirstoSigned f = IFirstoSigned(target);
            if (a.schemaVersion != 2 || target.codehash != signedCodeHash || f.paused() || f.SIGNED_ASK_SCHEMA_VERSION() != 2 || f.isSignedAskNonceInvalidated(a.maker,a.nonce) || f.feeBpsAtEpoch(a.feeEpoch) != a.feeBps || askConsumed[digest(a)]) return false;
            return SignatureChecker.isValidSignatureNow(a.maker,digest(a),sig);
        }
        if (target != BATCH && target != PREVIOUS_BATCH) return false;
        if (target.codehash != (target == BATCH ? batchCodeHash : previousBatchCodeHash) || a.schemaVersion != 1) return false;
        IFirstoBatch f = IFirstoBatch(target);
        if (f.paused() || f.defaultTakerFeeBps() != a.feeBps || f.feeEpoch() != a.feeEpoch || askConsumed[leafDigest(a,b.leafIndex)]) return false;
        (bool success,bytes memory result) = target.staticcall(abi.encodeWithSignature("isAskLeafInvalidated(address,uint256,uint256)",a.maker,a.nonce,b.leafIndex));
        if (!success || result.length != 32 || abi.decode(result,(bool))) return false;
        return MerkleProof.verify(b.proof,b.merkleRoot,leafDigest(a,b.leafIndex)) && SignatureChecker.isValidSignatureNow(a.maker,batchDigest(a,b.merkleRoot,target),sig);
    }
    function register(Ask calldata a, bytes calldata sig) external nonReentrant returns (uint256) {
        BatchData memory b; require(_valid(a,b,sig,SIGNED),"FIRSTO_ORDER_CHANGED"); return _save(a,b,sig,SIGNED);
    }
    function registerBatch(Ask calldata a, BatchData calldata b, bytes calldata sig, address target) external nonReentrant returns (uint256) {
        require(_valid(a,b,sig,target),"FIRSTO_ORDER_CHANGED"); return _save(a,b,sig,target);
    }
    function _save(Ask memory a, BatchData memory b, bytes memory sig, address target) private returns (uint256 id) {
        bytes32 key = keccak256(abi.encode(a,b,sig,target)); id = registered[key]; if (id != 0) return id;
        id = nextListing++; asks[id] = a; batches[id] = b; signatures[id] = sig; venue[id] = target; registered[key] = id;
        emit OrderRegistered(id,orderDigest(id),collection,a.tokenId);
    }
    function listingView(uint256 id) public view returns (address seller,address token,uint256 tokenId,uint96 price,uint16 feeBps,bool valid) {
        Ask memory a = asks[id]; seller=a.maker; token=a.collection; tokenId=a.tokenId; price=uint96(_cost(a)); feeBps=a.feeBps;
        if (seller != address(0) && !consumed[id]) valid = _valid(a,batches[id],signatures[id],venue[id]);
    }
    function buy(uint256 id, uint96 expectedPrice) external payable nonReentrant {
        (,,,uint96 cost,,bool valid) = listingView(id);
        require(valid && cost == expectedPrice && msg.value == cost,"FIRSTO_EXACT_ORDER");
        consumed[id] = true; askConsumed[orderDigest(id)] = true;
        Ask memory a=asks[id]; BatchData memory b=batches[id];
        if (venue[id] == SIGNED) IFirstoSigned(SIGNED).fillSignedAsk{value:cost}(IFirstoSigned.AskV2(a.maker,a.collection,a.tokenId,a.nonce,a.price,a.expiry,a.payoutRecipient,a.feeBps,a.feeEpoch,a.schemaVersion),signatures[id],msg.sender);
        else IFirstoBatch(venue[id]).fillAsk{value:cost}(IFirstoBatch.Batch(a.maker,b.merkleRoot,a.nonce,a.expiry,a.payoutRecipient,a.feeBps,a.feeEpoch,a.schemaVersion),IFirstoBatch.Leaf(a.maker,a.collection,a.tokenId,a.price,a.payoutRecipient,a.feeBps,a.feeEpoch,a.nonce,b.leafIndex,a.schemaVersion),b.proof,signatures[id],msg.sender);
        require(IERC721(collection).ownerOf(a.tokenId) == msg.sender,"FIRSTO_NFT_DELIVERY"); emit OrderPurchased(id,msg.sender);
    }
}
