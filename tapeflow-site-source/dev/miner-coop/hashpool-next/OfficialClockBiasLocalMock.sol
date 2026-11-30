// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
import "hashpool-next/BscOfficialClock.sol";
/// @notice LOCAL fault injection ONLY. Its deployed runtime is installed over a clock in an
/// isolated fork to test an unexpected index model. The concrete pool constructor rejects
/// this code; no production selector or tester privilege can install or select this mock.
contract OfficialClockBiasLocalMock {
    IOfficialGlobalClock public constant MINING=IOfficialGlobalClock(0x7E2E0DC66a3bD9103E69b766afA62d9f7b697b46);
    uint256 public immutable bias;
    constructor(uint256 bias_) { require(block.chainid==31337,"LOCAL_TEST_CHAIN_ONLY");bias=bias_; }
    function checkpoint() external returns(uint256) { MINING.poke();return MINING.accVerif()+bias; }
    function storedIndex() external view returns(uint256) { return MINING.accVerif()+bias; }
}
