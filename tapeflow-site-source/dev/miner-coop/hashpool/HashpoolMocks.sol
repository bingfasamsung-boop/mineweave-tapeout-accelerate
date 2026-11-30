// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "hashpool/HashratePool.sol";

// Test contracts only. NEVER part of mainnet deployment plan.
contract HashpoolMockBem is ERC20 {
    constructor() ERC20("Mock BEM","BEM") {}
    function decimals() public pure override returns(uint8){return 8;}
    function mint(address to,uint256 amount) external {_mint(to,amount);}
}
contract HashpoolMockNFT is ERC721 {
    constructor() ERC721("Mock miner","M") {}
    function mint(address to,uint256 id) external {_mint(to,id);}
}
contract HashpoolMockSource is IHashrateSource {
    HashpoolMockBem public immutable bem;
    struct State {uint256 power;uint256 accrued;uint256 rate;uint256 since;bool eligible;bool revoked;bool unreadable;bool unclaimable;}
    mapping(bytes32=>State) public states;
    bool public exhaustHarvestGas;
    constructor(address bem_){bem=HashpoolMockBem(bem_);}
    function key(address c,uint256 id) public pure returns(bytes32){return keccak256(abi.encode(c,id));}
    function configure(address c,uint256 id,uint256 power,uint256 accrued,uint256 rate) external {states[key(c,id)]=State(power,accrued,rate,block.timestamp,true,false,false,false);}
    function inspect(address c,uint256 id) external view returns(uint256,bool,bool){State storage s=states[key(c,id)];require(!s.unreadable,"SOURCE_UNREADABLE");return(s.power,s.eligible,s.revoked);}
    function pending(address c,uint256 id) public view returns(uint256){State storage s=states[key(c,id)];require(!s.unreadable,"SOURCE_UNREADABLE");return s.accrued+(block.timestamp-s.since)*s.rate;}
    function harvest(address c,uint256 id) external {if(exhaustHarvestGas){assembly { invalid() }}State storage s=states[key(c,id)];require(!s.unclaimable,"SOURCE_CLAIM_FAILED");uint256 amount=pending(c,id);s.accrued=0;s.since=block.timestamp;bem.mint(IERC721(c).ownerOf(id),amount);}
    function setExhaustHarvestGas(bool value) external {exhaustHarvestGas=value;}
    function add(address c,uint256 id,uint256 amount) external {states[key(c,id)].accrued+=amount;}
    function faults(address c,uint256 id,bool unreadable,bool unclaimable) external {State storage s=states[key(c,id)];s.unreadable=unreadable;s.unclaimable=unclaimable;}
    function revoke(address c,uint256 id) external {State storage s=states[key(c,id)];s.eligible=false;s.revoked=true;s.power=0;s.rate=0;}
    function changePower(address c,uint256 id,uint256 power) external {states[key(c,id)].power=power;}
}
contract HashpoolRejector {
    receive() external payable {revert("NO_NATIVE");}
}
interface IMockLegacyMining {
    function eligible(address,uint256) external view returns(bool);
    function pending(address,uint256) external view returns(uint256);
    function claim(address,uint256) external;
    function broken() external view returns(bool);
}
contract HashpoolLegacySourceMock is IHashrateSource {
    IMockLegacyMining public immutable mining;
    mapping(bytes32=>uint256) public power;
    mapping(bytes32=>bool) public revoked;
    constructor(address mining_){mining=IMockLegacyMining(mining_);}
    function setPower(address c,uint256 id,uint256 p) external {power[keccak256(abi.encode(c,id))]=p;}
    function setRevoked(address c,uint256 id) external {revoked[keccak256(abi.encode(c,id))]=true;}
    function inspect(address c,uint256 id) external view returns(uint256,bool,bool){bytes32 k=keccak256(abi.encode(c,id));return(power[k],mining.eligible(c,id)&&!revoked[k],revoked[k]);}
    function pending(address c,uint256 id) external view returns(uint256){require(!mining.broken(),"UPSTREAM_READ_FAILED");return mining.pending(c,id);}
    function harvest(address c,uint256 id) external {mining.claim(c,id);}
}
contract HashpoolReenteringReceiver is IERC721Receiver {
    address public target;
    bool public attempted;
    bool public reentered;
    bool public reject;
    function setTarget(address value,bool reject_) external {target=value;reject=reject_;}
    function execute(address to,bytes calldata data) external returns(bytes memory){(bool ok,bytes memory value)=to.call(data);require(ok,"EXECUTE_FAILED");return value;}
    function _callback() private {require(!reject,"REJECT_DELIVERY");attempted=true;(reentered,)=target.call(abi.encodeWithSignature("claim()"));}
    function onERC721Received(address,address,uint256,bytes calldata) external returns(bytes4){_callback();return this.onERC721Received.selector;}
    function onERC1155Received(address,address,uint256,uint256,bytes calldata) external returns(bytes4){_callback();return this.onERC1155Received.selector;}
    function onERC1155BatchReceived(address,address,uint256[] calldata,uint256[] calldata,bytes calldata) external pure returns(bytes4){revert("NO_BATCH");}
    function supportsInterface(bytes4 id) external pure returns(bool){return id==0x01ffc9a7||id==0x4e2312e0;}
}
