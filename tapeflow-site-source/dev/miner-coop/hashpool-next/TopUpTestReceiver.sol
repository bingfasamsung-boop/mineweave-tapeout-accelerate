// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";

contract TopUpTestReceiver is IERC721Receiver {
    bool public rejectNFT;
    address public reentryTarget;
    bytes public reentryData;
    bool public attempted;
    bool public reentered;
    constructor() { require(block.chainid == 31337, "LOCAL_TEST_CHAIN_ONLY"); }
    function configure(bool reject_, address target, bytes calldata data) external { rejectNFT=reject_;reentryTarget=target;reentryData=data; }
    function execute(address target, bytes calldata data) external payable returns (bytes memory result) {
        bool ok; (ok,result) = target.call{value:msg.value}(data);
        if (!ok) assembly { revert(add(result,32),mload(result)) }
    }
    function onERC721Received(address,address,uint256,bytes calldata) external returns (bytes4) {
        require(!rejectNFT,"REJECT_NFT");
        if (reentryTarget != address(0)) { attempted=true;(reentered,) = reentryTarget.call(reentryData); }
        return this.onERC721Received.selector;
    }
}
