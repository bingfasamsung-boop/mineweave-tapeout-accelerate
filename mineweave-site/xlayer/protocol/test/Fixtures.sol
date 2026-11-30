// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC721/ERC721.sol";

contract FixtureToken is ERC20 {
    uint8 private immutable precision;
    address public immutable bem;
    bool public taxed;
    address public blockedRecipient;
    constructor(uint8 p, address reward) ERC20("Fixture", "TEST") { precision = p; bem = reward; }
    function decimals() public view override returns (uint8) { return precision; }
    function mint(address who, uint256 amount) external { _mint(who, amount); }
    function setTax(bool enabled) external { taxed = enabled; }
    function setBlockedRecipient(address recipient) external { blockedRecipient = recipient; }
    function _update(address from, address to, uint256 amount) internal override {
        require(blockedRecipient == address(0) || to != blockedRecipient, "RECIPIENT");
        uint256 fee = taxed && from != address(0) && to != address(0) ? amount / 100 : 0;
        if (fee != 0) super._update(from, address(1), fee);
        super._update(from, to, amount - fee);
    }
    function lossEpoch() external pure returns (uint256) { return 0; }
    function paused() external pure returns (bool) { return false; }
}

contract FixtureMiner is ERC721 {
    constructor() ERC721("Test circuit", "TESTCPU") {}
    function mint(address who, uint256 id) external { _mint(who, id); }
}

contract FixtureWrappedNative is ERC20 {
    constructor() ERC20("Wrapped native fixture","WTEST") {}
    function deposit() external payable { _mint(msg.sender, msg.value); }
}

contract FixtureFarmRewards {
    address public immutable fab;
    constructor(address fab_) { fab = fab_; }
    function claimable(address) external pure returns (uint256) { return 123; }
    function claim() external { FixtureToken(fab).mint(msg.sender, 123); }
}

contract FixtureSource {
    address public immutable reward;
    constructor(address reward_) { reward = reward_; }
    function eligible(address, uint256) external pure returns (bool) { return true; }
    function originKey(address c, uint256 id) external view returns (bytes32) { return keccak256(abi.encode(block.chainid,c,id)); }
    function pending(address, uint256) external pure returns (uint256) { return 1e8; }
    function claim(address c, uint256 id) external { FixtureToken(reward).mint(IERC721(c).ownerOf(id), 1e8); }
}

contract FixturePrice {
    address public immutable bem;
    address public immutable usdt;
    uint256 public immutable unit;
    constructor(address asset, address stable, uint256 unit_) { bem = asset; usdt = stable; unit = unit_; }
    function quote(uint256 amount) public view returns (uint256, uint64) { return (amount * 1e6 / unit, uint64(block.timestamp)); }
    function riskQuote(uint256 amount) external view returns (uint256, uint256, uint64) {
        (uint256 value, uint64 at) = quote(amount); return (value, value, at);
    }
}
