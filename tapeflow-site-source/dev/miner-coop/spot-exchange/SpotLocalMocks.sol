// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract SpotTestBem is ERC20 {
    uint256 public mode;
    mapping(address=>bool) public blocked;
    constructor() ERC20("LOCAL TEST BEM","TEST-BEM") { require(block.chainid==31337||block.chainid==31338,"LOCAL_ONLY"); }
    function decimals() public pure override returns(uint8){return 8;}
    function mint(address user,uint256 value) external {_mint(user,value);}
    function setMode(uint256 value) external {mode=value;}
    function blockRecipient(address user,bool value) external {blocked[user]=value;}
    function transfer(address to,uint256 amount) public override returns(bool){if(mode==1)return false;super.transfer(to,amount);return mode!=2;}
    function _update(address from,address to,uint256 amount) internal override {
        require(!blocked[to],"RECIPIENT_BLOCKED");
        if(mode==3&&from!=address(0)&&to!=address(0)){uint256 tax=amount/100;super._update(from,address(0),tax);super._update(from,to,amount-tax);}
        else super._update(from,to,amount);
    }
}
contract SpotTestH is ERC20 {
    address public immutable bem;
    bool public paused;
    uint256 public lossEpoch;
    uint256 public index;
    mapping(address=>uint256) public at;
    mapping(address=>uint256) public owed;
    constructor(address bem_) ERC20("LOCAL TEST H","TEST-H"){require(block.chainid==31337||block.chainid==31338,"LOCAL_ONLY");bem=bem_;}
    function mint(address user,uint256 value) external {_mint(user,value);}
    function setPaused(bool value) external {paused=value;}
    function setEpoch(uint256 value) external {lossEpoch=value;}
    function addIncome(uint256 value) external {index+=value*1e18/totalSupply();}
    function earned(address user) external view returns(uint256){return owed[user]+balanceOf(user)*(index-at[user])/1e18;}
    function _settle(address user) private {if(user!=address(0)){owed[user]+=balanceOf(user)*(index-at[user])/1e18;at[user]=index;}}
    function _update(address from,address to,uint256 amount) internal override {require(!paused,"POOL_PAUSED");_settle(from);_settle(to);super._update(from,to,amount);}
}
contract SpotTestWallet {
    bool public rejectNative=true;
    address public reentryTarget;
    bytes public reentryData;
    bool public reentered;
    constructor(){require(block.chainid==31337||block.chainid==31338,"LOCAL_ONLY");}
    function configure(bool reject_,address target_,bytes calldata data_) external {rejectNative=reject_;reentryTarget=target_;reentryData=data_;}
    function execute(address target,bytes calldata data) external payable returns(bytes memory){(bool ok,bytes memory out)=target.call{value:msg.value}(data);require(ok,"TEST_EXECUTE_FAILED");return out;}
    receive() external payable {require(!rejectNative,"REJECT_NATIVE");if(reentryTarget!=address(0)){(bool ok,)=reentryTarget.call(reentryData);reentered=ok;}}
}
