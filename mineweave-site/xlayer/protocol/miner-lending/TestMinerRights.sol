// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface ILocalMint { function mint(address,uint256) external; }
contract TestFundingFarm {
    mapping(address => uint256) public claimable;
    function set(address holder, uint256 amount) external { claimable[holder] = amount; }
    function claim() external {
        uint256 amount = claimable[msg.sender];
        require(amount > 0);
        delete claimable[msg.sender];
        ILocalMint(0x72F349B1Eee7833B26f8C81a8410775A4e231ed2).mint(msg.sender, amount);
    }
}

import {IFabMining} from "FabMiningSource.sol";
import {FixtureToken, FixtureMiner} from "Fixtures.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";

contract TestPodMining {
    address public constant token=0x72F349B1Eee7833B26f8C81a8410775A4e231ed2;
    bool public paused;
    mapping(bytes32=>IFabMining.Miner) private records;
    mapping(bytes32=>uint256) public pending;
    function minerKey(address c,uint256 id) public pure returns(bytes32){return keccak256(abi.encodePacked(c,id));}
    function processorMultiplier(address) external pure returns(uint32){return 3;}
    function configure(address c,uint64 id,uint8 status,uint128 weight) external {
        IFabMining.Miner storage m=records[minerKey(c,id)];
        m.circuits=c; m.circuitId=id; m.status=status; m.taskId=1; m.verifWeight=weight;
        m.bstar=3; m.mult=3; m.boostBps=10_000;
    }
    function setPending(address c,uint256 id,uint256 amount) external { pending[minerKey(c,id)]=amount; }
    function getMiner(bytes32 k) external view returns(IFabMining.Miner memory) {return records[k];}
    function claim(bytes32 key) external {
        IFabMining.Miner storage m=records[key]; uint256 n=pending[key]; pending[key]=0;
        if(n>0) FixtureToken(token).mint(IERC721(m.circuits).ownerOf(m.circuitId),n);
    }
}
contract TestPodLens {
    address public constant mining=0x4F6A2312D80753BdAFd35DDB1Bf4BB14C43F8265;
    function pendingLive(bytes32 k) external view returns(uint256) { return TestPodMining(mining).pending(k); }
    function refsEligible(address,uint256) external pure returns(bool) {return true;}
}
contract TestRigVoucher is FixtureMiner {
    address public immutable originCollection;
    constructor(address sourceCollection){originCollection=sourceCollection;}
    function rigs(uint256 id) external view returns(address,uint64,uint256,uint256) {
        ownerOf(id); return(originCollection,uint64(block.timestamp),id+500,9);
    }
    function payeeAt(uint256 id,uint256) external view returns(address) {return ownerOf(id);}
}
