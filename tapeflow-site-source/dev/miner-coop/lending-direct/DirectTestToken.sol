// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
// Synthetic failure models only, never an approved deployment target.
contract DirectTestToken is ERC20 {
    uint8 private immutable places;
    mapping(address=>uint8) public mode;
    address public callback;
    bytes public callbackData;
    bool public reentered;
    constructor(uint8 places_) ERC20("LOCAL DIRECT ONLY","LOCAL") { require(block.chainid == 31337,"LOCAL_ONLY");places=places_; }
    function decimals() public view override returns(uint8) { return places; }
    function mint(address to,uint256 amount) external { _mint(to,amount); }
    function set(address to,uint8 mode_) external { mode[to]=mode_; }
    function setCallback(address to,bytes calldata data) external { callback=to;callbackData=data; }
    function transfer(address to,uint256 amount) public override returns(bool) {
        require(mode[to]!=1,"LOCAL_REJECT");
        super.transfer(to,amount);
        if(mode[to]==2)return false;
        if(mode[to]==3&&amount>0)_burn(to,1);
        if(callback!=address(0))(reentered,)=callback.call(callbackData);
        return true;
    }
}
