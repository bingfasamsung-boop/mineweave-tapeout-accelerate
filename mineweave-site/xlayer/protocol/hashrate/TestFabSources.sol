// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IFabMining} from "FabMiningSource.sol";

contract TestFabCash is ERC20 {
    constructor() ERC20("Sandbox FAB","tFAB") {}
    function decimals() public pure override returns(uint8){return 8;}
    function mint(address to,uint256 n) external {_mint(to,n);}
}
contract TestFmmCash is ERC20 {
    constructor() ERC20("Sandbox FMM","tFMM") {}
}
contract TestFabPod {
    address public constant token = 0x72F349B1Eee7833B26f8C81a8410775A4e231ed2;
    address public constant circuit = 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6;
    bool public paused;
    mapping(bytes32=>IFabMining.Miner) private miners;
    mapping(bytes32=>uint256) public pending;
    mapping(uint256=>bool) public coolingOnTransfer;
    function minerKey(address c,uint256 id) public pure returns(bytes32){return keccak256(abi.encodePacked(c,id));}
    function processorMultiplier(address) external pure returns(uint256){return 6;}
    function getMiner(bytes32 key) external view returns(IFabMining.Miner memory){return miners[key];}
    function register(uint64 id,uint32 boost) external {
        IFabMining.Miner storage m=miners[minerKey(circuit,id)];
        m.circuits=circuit;m.circuitId=id;m.taskId=2;m.mult=6;m.bstar=3;m.boostBps=boost;
        m.status=1;m.verifWeight=uint128(uint256(1800)*boost/10000);
    }
    function expectCooling(uint64 id) external {coolingOnTransfer[id]=true;}
    function onTransfer(uint256 id) external {
        require(msg.sender==circuit);
        IFabMining.Miner storage m=miners[minerKey(circuit,id)];
        m.boostBps=10000;
        if(coolingOnTransfer[id]){m.status=3;m.verifWeight=0;}else{m.verifWeight=1800;}
    }
    function addIncome(uint256 id,uint256 amount) external {pending[minerKey(circuit,id)]+=amount;}
    function claim(bytes32 key) external {
        uint256 amount=pending[key];delete pending[key];
        TestFabCash(token).mint(ERC721(circuit).ownerOf(miners[key].circuitId),amount);
    }
}
contract TestFabNFT is ERC721 {
    TestFabPod private constant pod=TestFabPod(0x4F6A2312D80753BdAFd35DDB1Bf4BB14C43F8265);
    constructor() ERC721("Sandbox FAB Circuit","TEST") {}
    function mint(address to,uint256 id) external {_mint(to,id);}
    function _update(address to,uint256 id,address auth) internal override returns(address) {
        address old=super._update(to,id,auth);
        if(old!=address(0)&&to!=address(0))pod.onTransfer(id);
        return old;
    }
}
contract TestFabLens {
    TestFabPod public constant mining=TestFabPod(0x4F6A2312D80753BdAFd35DDB1Bf4BB14C43F8265);
    function refsEligible(address,uint256) external pure returns(bool){return true;}
    function pendingLive(bytes32 key) external view returns(uint256){return mining.pending(key);}
}
