// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "MinerCustody.sol";

contract MockBEM is ERC20 {
    mapping(address => bool) public blocked;
    constructor() ERC20("Local BEM - NOT MAINNET", "BEM") {}
    function decimals() public pure override returns(uint8) { return 8; }
    function mint(address to, uint256 amount) external { _mint(to,amount); }
    function setBlocked(address to, bool value) external { blocked[to] = value; }
    function _update(address from,address to,uint256 amount) internal override { require(!blocked[to],"MOCK_REJECT_BEM"); super._update(from,to,amount); }
}
contract MockCircuit is ERC721 {
    constructor() ERC721("Local verified circuit fixture", "LOCAL-CIRCUIT") {}
    function mint(address to,uint256 id) external { _safeMint(to,id); }
}
contract MockMining is IMiningSource {
    MockBEM public immutable bem;
    mapping(bytes32 => bool) public verified;
    mapping(bytes32 => uint256) public rate;
    mapping(bytes32 => uint256) public last;
    bool public broken;
    constructor(address bem_) { bem = MockBEM(bem_); }
    function minerKey(address collection,uint256 tokenId) public pure returns(bytes32) { return keccak256(abi.encodePacked(collection,tokenId)); }
    function configure(address collection,uint256 tokenId,uint256 atomicPerDay,bool eligible_) external {
        bytes32 key = minerKey(collection,tokenId); verified[key] = eligible_; rate[key] = atomicPerDay; if(last[key] == 0) last[key] = block.timestamp;
    }
    function setBroken(bool value) external { broken = value; }
    function eligible(address collection,uint256 tokenId) external view returns(bool) { return verified[minerKey(collection,tokenId)]; }
    function pending(address collection,uint256 tokenId) public view returns(uint256) { bytes32 key = minerKey(collection,tokenId); return (block.timestamp-last[key])*rate[key]/1 days; }
    function claim(address collection,uint256 tokenId) external {
        require(!broken,"MOCK_UPSTREAM_DOWN"); bytes32 key = minerKey(collection,tokenId); require(verified[key],"MOCK_NOT_VERIFIED");
        uint256 value = pending(collection,tokenId); last[key] = block.timestamp;
        bem.mint(IERC721(collection).ownerOf(tokenId),value);
    }
}

contract MockWBNB is ERC20 {
    constructor() ERC20("Local Wrapped BNB","WBNB") {}
    function deposit() external payable { _mint(msg.sender,msg.value); }
    function withdraw(uint256 amount) external { _burn(msg.sender,amount); (bool ok,) = msg.sender.call{value:amount}(""); require(ok,"NATIVE_REJECTED"); }
}
contract ContractParticipant is IERC721Receiver {
    bool public rejectNative = true;
    bool public rejectShares;
    function execute(address target,bytes calldata data) external payable returns(bytes memory) { (bool ok,bytes memory out)=target.call{value:msg.value}(data); require(ok,"PARTICIPANT_CALL_FAILED"); return out; }
    function setRejectNative(bool value) external { rejectNative=value; }
    function setRejectShares(bool value) external { rejectShares=value; }
    receive() external payable { require(!rejectNative,"NO_NATIVE"); }
    function onERC721Received(address,address,uint256,bytes calldata) external pure returns(bytes4) { return this.onERC721Received.selector; }
    function onERC1155Received(address,address,uint256,uint256,bytes calldata) external view returns(bytes4) { require(!rejectShares,"NO_SHARES"); return this.onERC1155Received.selector; }
    function onERC1155BatchReceived(address,address,uint256[] calldata,uint256[] calldata,bytes calldata) external view returns(bytes4) { require(!rejectShares,"NO_SHARES"); return this.onERC1155BatchReceived.selector; }
    function supportsInterface(bytes4 id) external pure returns(bool){return id==0x01ffc9a7||id==0x4e2312e0;}
}
contract MockCircuitMarket is IWholeMarket {
    struct Listing { address seller; address collection; uint256 tokenId; uint96 price; bool active; }
    mapping(uint256 => Listing) public listings;
    uint256 public nextListing = 1;
    bool public failBuys;
    bool public failViews;
    function list(address collection,uint256 tokenId,uint96 price) external returns(uint256 id) {
        require(IERC721(collection).ownerOf(tokenId) == msg.sender,"NOT_OWNER"); id = nextListing++; listings[id] = Listing(msg.sender,collection,tokenId,price,true);
    }
    function change(uint256 id,uint96 price,bool active) external { require(msg.sender == listings[id].seller,"NOT_SELLER"); listings[id].price = price; listings[id].active = active; }
    function setFailBuys(bool value) external { failBuys = value; }
    function setFailViews(bool value) external { failViews = value; }
    function listingView(uint256 id) external view returns(address seller,address collection,uint256 tokenId,uint96 price,uint16 feeBps,bool valid) {
        require(!failViews,"MOCK_MARKET_VIEW_UNAVAILABLE");
        Listing memory l = listings[id]; seller=l.seller; collection=l.collection; tokenId=l.tokenId; price=l.price; feeBps=0;
        if(!l.active||collection==address(0))return(seller,collection,tokenId,price,feeBps,false);
        try IERC721(collection).ownerOf(tokenId) returns(address owner){valid=owner==seller&&(IERC721(collection).getApproved(tokenId)==address(this)||IERC721(collection).isApprovedForAll(seller,address(this)));}catch{valid=false;}
    }
    function buy(uint256 id,uint96 expectedPrice) external payable {
        Listing storage l = listings[id]; require(!failBuys && l.active && l.price == expectedPrice && msg.value == l.price,"MOCK_BUY_FAILED");
        l.active=false; IERC721(l.collection).safeTransferFrom(l.seller,msg.sender,l.tokenId);
        (bool ok,) = l.seller.call{value:msg.value}(""); require(ok,"MOCK_SELLER_REJECT");
    }
}
