// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "@openzeppelin/contracts/utils/Strings.sol";
import "@openzeppelin/contracts/utils/Base64.sol";

/// @notice Immutable self-contained wallet metadata; no mutable server or platform image override.
contract MinerCertificateMetadata {
    using Strings for uint256;
    function render(uint256 id,address collection,uint256 tokenId,uint256 total) external view returns(string memory) {
        bool xlayer=block.chainid==31338||block.chainid==196;
        string memory mode=block.chainid==31337||block.chainid==31338 ? "LOCAL TEST ASSET" : "MINER SHARE CERTIFICATE";
        string memory svg=string.concat('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="720" viewBox="0 0 600 720"><rect width="600" height="720" rx="36" fill="#f1f7ff"/><rect x="32" y="32" width="536" height="656" rx="28" fill="white" stroke="#ccdefa"/><rect x="180" y="115" width="240" height="240" rx="42" fill="#146bfa"/><path d="M232 179h136v35h-48v94h-40v-94h-48z" fill="white"/><g font-family="Arial,sans-serif" text-anchor="middle" fill="#09213d"><text x="300" y="420" font-size="32" font-weight="700">',xlayer?'TapeFlow X':'TapeFlow','</text><text x="300" y="462" font-size="18">',xlayer?'Rig rights #':'Miner #',tokenId.toString(),'</text><text x="300" y="509" font-size="28" font-weight="700">1 / ',total.toString(),'</text><text x="300" y="548" font-size="16">Certificate #',id.toString(),'</text><text x="300" y="599" font-size="12" fill="#6083b5">',mode,'</text><text x="300" y="625" font-size="12" fill="#6083b5">CURRENT HOLDERS RECEIVE UNALLOCATED BEM</text><text x="300" y="650" font-size="12" fill="#6083b5">CHAIN ',block.chainid.toString(),'</text></g></svg>');
        string memory attributes=string.concat('[{"trait_type":"Chain ID","value":',block.chainid.toString(),'}, {"trait_type":"Miner ID","value":',tokenId.toString(),'}, {"trait_type":"Fixed shares","value":',total.toString(),'}, {"trait_type":"Underlying collection","value":"',Strings.toHexString(uint160(collection),20),'"}, {"trait_type":"Unit ownership","value":"1/',total.toString(),'"}]');
        return string.concat('data:application/json;base64,',Base64.encode(bytes(string.concat('{"name":"TapeFlow Miner #',tokenId.toString(),' Share","description":"Fixed ownership shares of one custodied miner. Unallocated BEM follows shares; payout uses current holders. Platform has emergency NFT transfer authority. No guaranteed returns. ',mode,'.","image":"data:image/svg+xml;base64,',Base64.encode(bytes(svg)),'","attributes":',attributes,'}'))));
    }
}
