// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";

// LOCAL TEST ONLY; never exposed by the mainnet production artifact endpoint.
contract DirectSettlementReceiver is ERC1155Holder {
    uint256 public mode;
    bool public rejectShares;
    address public reentryTarget;
    bytes public reentryData;
    function configure(uint256 mode_,address target,bytes calldata data) external {mode=mode_;reentryTarget=target;reentryData=data;}
    function setRejectShares(bool value) external {rejectShares=value;}
    function execute(address target,bytes calldata data) external payable returns(bytes memory){
        (bool ok,bytes memory out)=target.call{value:msg.value}(data);require(ok,"RECEIVER_EXECUTE_FAILED");return out;
    }
    receive() external payable {
        if(mode==1)revert("NATIVE_REJECTED");
        if(mode==2){while(gasleft()>100){}revert("GAS_GRIEF");}
        if(mode==3){(bool ok,)=reentryTarget.call(reentryData);require(!ok,"REENTRY_SUCCEEDED");}
    }
    function onERC1155Received(address,address,uint256,uint256,bytes memory) public view override returns(bytes4){
        require(!rejectShares,"SHARES_REJECTED");return this.onERC1155Received.selector;
    }
}

contract DirectSettlementTestBEM is ERC20 {
    mapping(address=>uint256) public mode;
    constructor() ERC20("LOCAL adversarial BEM","TEST-BEM"){}
    function decimals() public pure override returns(uint8){return 8;}
    function mint(address to,uint256 value) external {_mint(to,value);}
    function setMode(address to,uint256 value) external {mode[to]=value;}
    function transfer(address to,uint256 value) public override returns(bool){
        uint256 m=mode[to];
        if(m==1)revert("TOKEN_REJECTED");
        if(m==2){_transfer(msg.sender,to,value-1);_burn(msg.sender,1);return true;}
        if(m==5)return true;
        _transfer(msg.sender,to,value);
        if(m==3)return false;
        if(m==4){assembly {return(0,0)}}
        return true;
    }
}
