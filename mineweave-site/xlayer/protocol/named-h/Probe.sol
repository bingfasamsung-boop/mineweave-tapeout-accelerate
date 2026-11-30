// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
interface INamedPool {
    function symbol() external view returns(string memory);
    function name() external view returns(string memory);
    function source() external view returns(address);
    function configureShareBridge(address) external;
    function shareBridge() external view returns(address);
}
/// Ephemeral eth_call-only harness. It is never part of the deployed product.
contract NamedHProbe {
    function create(bytes memory code) private returns(address target) {
        assembly { target := create(0, add(code,32), mload(code)) }
        require(target!=address(0),"PROBE_CREATION_FAILED");
    }
    function addressValue(address target,bytes memory callData) private view returns(address) {
        (bool ok,bytes memory value)=target.staticcall(callData);require(ok,"PROBE_READ_FAILED");return abi.decode(value,(address));
    }
    function verify(bytes calldata poolCode,bytes calldata spotCode,bytes calldata loanCode,address[5] calldata cfg,string calldata expected,bool fab)
        external returns(address[4] memory deployed,string memory symbol,string memory name) {
        // cfg = ledger, source, reward, treasury, approver. The temporary probe
        // is the proposer solely for exercising configureShareBridge in eth_call.
        deployed[0]=create(bytes.concat(poolCode,abi.encode(cfg[0],cfg[1],address(this),cfg[4])));
        INamedPool pool=INamedPool(deployed[0]);symbol=pool.symbol();name=pool.name();
        require(keccak256(bytes(symbol))==keccak256(bytes(expected)),"PROBE_SYMBOL");
        require(pool.source()==cfg[1],"PROBE_SOURCE");
        deployed[1]=addressValue(deployed[0],abi.encodeWithSignature(fab?"fabShareBridge()":"rigShareBridge()"));
        pool.configureShareBridge(deployed[1]);require(pool.shareBridge()==deployed[1],"PROBE_BRIDGE");
        require(addressValue(deployed[1],abi.encodeWithSignature("legacy()"))==cfg[0],"PROBE_LEDGER");
        deployed[2]=create(bytes.concat(spotCode,abi.encode(deployed[0],cfg[3])));
        deployed[3]=create(bytes.concat(loanCode,abi.encode(deployed[0],cfg[2])));
        for(uint256 i=2;i<4;i++)require(addressValue(deployed[i],abi.encodeWithSignature("h()"))==deployed[0],"PROBE_MARKET_POOL");
    }
}
