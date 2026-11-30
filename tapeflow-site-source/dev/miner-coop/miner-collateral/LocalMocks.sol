// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "miner-collateral/MinerCollateralLending.sol";
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
contract CollateralTestToken is ERC20 {
    uint8 private immutable digits; bool public taxed;
    constructor(uint8 digits_) ERC20("LOCAL ONLY", "LOCAL") { digits = digits_; }
    function decimals() public view override returns (uint8) { return digits; }
    function mint(address to, uint256 n) external { _mint(to,n); }
    function setTax(bool v) external { taxed = v; }
    function _update(address from,address to,uint256 value) internal override {
        if (taxed && from != address(0) && to != address(0) && value > 0) { super._update(from,to,value-1);super._update(from,address(0),1); }
        else super._update(from,to,value);
    }
}
contract CollateralTestMiner is ERC721 {
    constructor() ERC721("LOCAL MINER","LOCAL") {}
    function mint(address to,uint256 id) external { _mint(to,id); }
}
contract CollateralTestShares is ERC1155 {
    CollateralTestToken public immutable bem;
    mapping(uint256=>mapping(address=>uint256)) public debt;
    mapping(uint256=>mapping(address=>uint256)) public expected;
    bool public fail; bool public delay;
    constructor(address b) ERC1155("local:") { bem=CollateralTestToken(b); }
    function mint(address to,uint256 id,uint256 n) external { _mint(to,id,n,""); }
    function set(address who,uint256 id,uint256 value,bool fail_,bool delay_) external { expected[id][who]=value;fail=fail_;delay=delay_; }
    function claim(uint256 id) external returns(uint256 value) {
        require(!fail,"SOURCE_FAILED");value=expected[id][msg.sender];require(value>0,"NO_INCOME");expected[id][msg.sender]=0;
        if(delay)debt[id][msg.sender]+=value;else bem.mint(msg.sender,value);
    }
    function retryPayment(uint256 id,address who) external { require(!fail,"SOURCE_FAILED");if(!delay){uint256 n=debt[id][who];debt[id][who]=0;bem.mint(who,n);} }
}
contract CollateralTestAdapter is IMinerCollateralAdapter {
    address public immutable bem; address public immutable ledger; address public immutable source;
    address public immutable miner;
    bool public broken; bool public eligible = true;
    mapping(uint256=>uint256) public pending;
    uint256 public version;
    constructor(address b,address l,address m) { bem=b;ledger=l;source=address(this);miner=m; }
    function configure(bool broken_,bool eligible_,uint256 version_) external { broken=broken_;eligible=eligible_;version=version_; }
    function setPending(uint256 id,uint256 n) external { pending[id]=n; }
    function inspect(uint8 kind,address collection,uint256 id,uint256 quantity) external view returns(bytes32) {
        require(!broken&&eligible&&((kind==0&&collection==miner&&quantity==1)||(kind==1&&collection==ledger&&quantity<=20&&quantity>0)),"NOT_ADMISSIBLE");
        return keccak256(abi.encode(kind,collection,id,quantity,version));
    }
    function income(uint8 kind,address collection,uint256 id,address holder,uint256) external view returns(uint256) {
        require(!broken,"READ_UNAVAILABLE");return kind==0?pending[id]:CollateralTestShares(collection).expected(id,holder);
    }
    function harvest(address collection,uint256 id) external { require(!broken&&IERC721(collection).ownerOf(id)==msg.sender,"CURRENT_HOLDER_ONLY");uint256 n=pending[id];pending[id]=0;CollateralTestToken(bem).mint(msg.sender,n); }
}
contract CollateralRejectReceiver is IERC721Receiver,IERC1155Receiver {
    bool public rejects;
    constructor(bool v) { rejects=v; }
    function setReject(bool v) external { rejects=v; }
    function execute(address to,bytes calldata data) external returns(bytes memory){(bool ok,bytes memory r)=to.call(data);require(ok,"LOCAL_EXECUTE_FAILED");return r;}
    function onERC721Received(address,address,uint256,bytes calldata) external view returns(bytes4){require(!rejects,"REJECT");return this.onERC721Received.selector;}
    function onERC1155Received(address,address,uint256,uint256,bytes calldata) external view returns(bytes4){require(!rejects,"REJECT");return this.onERC1155Received.selector;}
    function onERC1155BatchReceived(address,address,uint256[] calldata,uint256[] calldata,bytes calldata) external pure returns(bytes4){revert("REJECT");}
    function supportsInterface(bytes4 x) external pure returns(bool){return x==0x01ffc9a7||x==type(IERC1155Receiver).interfaceId;}
}
