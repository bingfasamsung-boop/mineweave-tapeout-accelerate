// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/proxy/Clones.sol";

interface IMinerCollateralAdapter {
    function bem() external view returns (address);
    function ledger() external view returns (address);
    function source() external view returns (address);
    function inspect(uint8 kind, address collection, uint256 id, uint256 quantity) external view returns (bytes32 identity);
    // Fresh strict reads. Reverts on unavailable source, never treats it as zero.
    function income(uint8 kind, address collection, uint256 id, address holder, uint256 quantity) external view returns (uint256 claimable);
}
interface IMinerNativeSource { function harvest(address collection, uint256 id) external; }
interface IMinerIncomeLedger {
    function claim(uint256 id) external returns (uint256);
    function debt(uint256 id, address who) external view returns (uint256);
    function retryPayment(uint256 id, address who) external;
}

/// @notice One loan, one collateral. No admin, price authority, generic call, or rescue operator.
/// Source failures may delay collateral delivery; they cannot give borrower income to the lender.
contract DirectMinerLoanVault is ReentrancyGuard, IERC721Receiver, IERC1155Receiver {
    using SafeERC20 for IERC20;
    address public immutable parent;
    IMinerCollateralAdapter public immutable adapter;
    IERC20 public immutable bem;
    address public borrower;
    address public collection;
    uint256 public tokenId;
    uint256 public quantity;
    uint8 public kind;
    bool private expecting;
    bool public received;
    bool public released;
    event IncomePaid(address indexed borrower, uint256 amount);

    constructor(address parent_, address adapter_) {
        parent = parent_; adapter = IMinerCollateralAdapter(adapter_); bem = IERC20(adapter.bem());
    }
    function initialize(address borrower_, uint8 kind_, address collection_, uint256 id_, uint256 quantity_) external {
        require(msg.sender == parent && borrower == address(0) && borrower_ != address(0), "INITIALIZE_ONCE");
        borrower = borrower_; kind = kind_; collection = collection_; tokenId = id_; quantity = quantity_; expecting = true;
    }
    function onERC721Received(address operator, address from, uint256 id, bytes calldata) external returns (bytes4) {
        require(expecting && kind == 0 && msg.sender == collection && operator == parent && from == borrower && id == tokenId && quantity == 1, "EXPECTED_721_ONLY");
        expecting = false; received = true; return this.onERC721Received.selector;
    }
    function onERC1155Received(address operator, address from, uint256 id, uint256 amount, bytes calldata) external returns (bytes4) {
        require(expecting && kind == 1 && msg.sender == collection && operator == parent && from == borrower && id == tokenId && amount == quantity, "EXPECTED_1155_ONLY");
        expecting = false; received = true; return this.onERC1155Received.selector;
    }
    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata) external pure returns (bytes4) { revert("NO_BATCH_INJECTION"); }
    function supportsInterface(bytes4 id) external pure returns (bool) { return id == 0x01ffc9a7 || id == type(IERC1155Receiver).interfaceId; }
    function _held() private view {
        require(received && !released, "LOCKED_ONLY");
        if (kind == 0) require(IERC721(collection).ownerOf(tokenId) == address(this), "MISSING_MINER");
        else require(IERC1155(collection).balanceOf(address(this), tokenId) == quantity, "MISSING_SHARES");
    }
    function assertHeld() external view { _held(); }
    function _settle() private {
        _held();
        if (kind == 0) {
            if (adapter.income(kind, collection, tokenId, address(this), quantity) > 0) IMinerNativeSource(adapter.source()).harvest(collection, tokenId);
            require(adapter.income(kind, collection, tokenId, address(this), quantity) == 0, "NATIVE_INCOME_NOT_SETTLED");
        } else {
            // Old ledger rounds each holder's allocation. At most 20 atomic BEM
            // rounding steps; residue below this holder's one-unit entitlement
            // follows the old shares. No promise of an invented precise timestamp.
            uint256 pending = adapter.income(kind, collection, tokenId, address(this), quantity);
            for (uint256 i; pending > 0 && i < 20; ++i) {
                IMinerIncomeLedger(collection).claim(tokenId);
                pending = adapter.income(kind, collection, tokenId, address(this), quantity);
            }
            require(pending == 0, "SHARE_INCOME_NOT_SETTLED");
        }
    }
    event IncomeDeferred(address indexed borrower, uint256 amount);
    function payIncomeDirect() external returns (uint256 amount) {
        require(msg.sender == address(this), "SELF_ONLY");
        amount = bem.balanceOf(address(this)); uint256 beforeBorrower = bem.balanceOf(borrower);
        if (amount > 0) bem.safeTransfer(borrower, amount);
        require(bem.balanceOf(address(this)) == 0 && bem.balanceOf(borrower) - beforeBorrower == amount, "EXACT_INCOME");
    }
    function release(address recipient) external nonReentrant {
        require(msg.sender == parent && recipient != address(0) && recipient != address(this) && recipient != parent, "PARENT_RECIPIENT_ONLY");
        _settle(); released = true;
        if (kind == 0) {
            IERC721(collection).safeTransferFrom(address(this), recipient, tokenId);
            require(IERC721(collection).ownerOf(tokenId) == recipient, "EXACT_MINER_DELIVERY");
        } else {
            uint256 beforeRecipient = IERC1155(collection).balanceOf(recipient, tokenId);
            IERC1155(collection).safeTransferFrom(address(this), recipient, tokenId, quantity, "");
            require(IERC1155(collection).balanceOf(address(this), tokenId) == 0 && IERC1155(collection).balanceOf(recipient, tokenId) - beforeRecipient == quantity, "EXACT_SHARE_DELIVERY");
        }
        uint256 cash = bem.balanceOf(address(this));
        if (cash > 0) {
            require(gasleft() >= 220000, "INCOME_GAS_RESERVE");
            try this.payIncomeDirect{gas:150000}() returns (uint256 paid) { emit IncomePaid(borrower, paid); }
            catch { emit IncomeDeferred(borrower, cash); }
        }
    }
    // Permissionless trigger, immutable borrower beneficiary, including late old-ledger debt.
    function claimIncome() external nonReentrant returns (uint256 amount) {
        require(borrower != address(0), "INITIALIZED_ONLY");
        if (!released) _settle();
        if (kind == 1 && IMinerIncomeLedger(collection).debt(tokenId, address(this)) > 0) IMinerIncomeLedger(collection).retryPayment(tokenId, address(this));
        amount = bem.balanceOf(address(this));
        if (amount > 0) {
            uint256 beforeBorrower = bem.balanceOf(borrower);
            bem.safeTransfer(borrower, amount);
            require(bem.balanceOf(address(this)) == 0 && bem.balanceOf(borrower) - beforeBorrower == amount, "EXACT_INCOME");
        }
        emit IncomePaid(borrower, amount);
    }
}

contract DirectMinerLoanFundingVault is ReentrancyGuard {
    using SafeERC20 for IERC20;
    address public immutable parent;
    address public lender;
    IERC20 public token;
    uint256 public principal;
    bool public closed;
    constructor(address parent_) { parent = parent_; }
    function initialize(address lender_, address token_, uint256 principal_) external {
        require(msg.sender == parent && lender == address(0) && lender_ != address(0) && principal_ > 0, "INITIALIZE_ONCE");
        lender = lender_; token = IERC20(token_); principal = principal_;
    }
    function _send(address to, uint256 amount) private {
        require(to != address(0) && to != address(this) && to != parent, "BAD_RECIPIENT");
        uint256 beforeOwn = token.balanceOf(address(this)); uint256 beforeTo = token.balanceOf(to);
        if (amount > 0) token.safeTransfer(to, amount);
        require(beforeOwn - token.balanceOf(address(this)) == amount && token.balanceOf(to) - beforeTo == amount, "EXACT_FUNDING");
    }
    function pay(address to) external nonReentrant {
        require(msg.sender == parent && lender != address(0) && !closed, "PARENT_OPEN_ONLY");
        closed = true; _send(to, principal);
    }
    function refund() external nonReentrant {
        require(msg.sender == parent && lender != address(0) && !closed, "PARENT_OPEN_ONLY");
        closed = true; _send(lender, token.balanceOf(address(this)));
    }
    function sweep() external nonReentrant {
        require(msg.sender == parent && lender != address(0) && closed, "PARENT_CLOSED_ONLY");
        _send(lender, token.balanceOf(address(this)));
    }
}

/// @notice Independent ERC721 / legacy ERC1155 fixed-term P2P. No LTV liquidation,
/// platform fee, administrator, mutable source, pooled collateral or upgrade.
contract DirectMinerCollateralLending is ReentrancyGuard {
    using SafeERC20 for IERC20;
    uint256 public constant GRACE = 3 days;
    uint256 public constant MAX_TERM = 365 days;
    uint256 public constant MAX_OFFER_LIFE = 90 days;
    IMinerCollateralAdapter public immutable adapter;
    IERC20 public immutable bem;
    IERC20 public immutable usdt;
    address public immutable collateralImplementation;
    address public immutable fundingImplementation;
    uint256 public nextLoan = 1;
    uint256 public nextOffer = 1;
    enum Status { Unknown, Requested, Active, Repaid, Delivered, Cancelled }
    enum OfferStatus { Unknown, Open, Matched, Cancelled }
    struct Terms {
        uint8 kind; address collection; uint256 tokenId; uint256 quantity;
        bytes32 assetHash; address loanToken; uint256 principal; uint256 repayment;
        uint64 duration; uint64 offerExpiry; bool allowRenewal;
    }
    struct Loan {
        address borrower; address lender; address vault; Terms terms; bytes32 termsHash;
        uint256 repayment; uint64 originalDueAt; uint64 dueAt; Status status; bool renewed;
    }
    struct Offer { address lender; address vault; Terms terms; bytes32 termsHash; OfferStatus status; uint256 loanId; }
    mapping(uint256 => Loan) private loans;
    mapping(uint256 => Offer) private offers;
    mapping(address => mapping(address => uint256)) public proceeds;
    mapping(address => uint256) public liabilities;
    event Requested(uint256 indexed id, address indexed borrower, address vault, bytes32 termsHash);
    event Offered(uint256 indexed id, address indexed lender, address vault, bytes32 termsHash);
    event Funded(uint256 indexed id, address indexed lender, uint256 dueAt);
    event OfferClosed(uint256 indexed id, bool matched, uint256 loanId);
    event Repaid(uint256 indexed id, uint256 repayment);
    event Renewed(uint256 indexed id, uint256 dueAt, uint256 repayment);
    event CollateralReleased(uint256 indexed id, address indexed recipient, bool defaulted);
    event RequestCancelled(uint256 indexed id);
    event Withdrawn(address indexed user, address indexed token, uint256 amount);

    constructor(address adapter_, address usdt_) {
        require(adapter_.code.length > 0 && usdt_.code.length > 0, "CODE_BINDINGS");
        adapter = IMinerCollateralAdapter(adapter_); bem = IERC20(adapter.bem()); usdt = IERC20(usdt_);
        require(address(bem) != usdt_ && IERC20Metadata(address(bem)).decimals() == 8 && IERC20Metadata(usdt_).decimals() == 18, "EXACT_TOKENS");
        collateralImplementation = address(new DirectMinerLoanVault(address(this), adapter_));
        fundingImplementation = address(new DirectMinerLoanFundingVault(address(this)));
    }
    function loan(uint256 id) external view returns (Loan memory) { return loans[id]; }
    function offer(uint256 id) external view returns (Offer memory) { return offers[id]; }
    function foreclosureAt(uint256 id) public view returns (uint256) { return uint256(loans[id].dueAt) + GRACE; }
    function _validate(Terms memory t) private view {
        require(t.kind <= 1 && t.quantity > 0 && (t.kind == 1 || t.quantity == 1), "COLLATERAL_TYPE");
        require(t.loanToken == address(bem) || t.loanToken == address(usdt), "USDT_OR_BEM_ONLY");
        require(t.principal > 0 && t.repayment >= t.principal && t.duration > 0 && t.duration <= MAX_TERM, "AMOUNT_AND_PERIOD");
        require(t.offerExpiry > block.timestamp && t.offerExpiry <= block.timestamp + MAX_OFFER_LIFE, "OFFER_EXPIRY");
        require(block.timestamp + 2 * uint256(t.duration) <= type(uint64).max, "TIME_OVERFLOW");
        if (t.allowRenewal) require(t.repayment <= type(uint256).max - (t.repayment - t.principal), "RENEWAL_OVERFLOW");
        require(t.assetHash != bytes32(0) && adapter.inspect(t.kind, t.collection, t.tokenId, t.quantity) == t.assetHash, "REVIEWED_ASSET");
    }
    function _lock(address borrower_, Terms memory t) private returns (address vault) {
        vault = Clones.clone(collateralImplementation);
        DirectMinerLoanVault(vault).initialize(borrower_, t.kind, t.collection, t.tokenId, t.quantity);
        if (t.kind == 0) {
            IERC721(t.collection).safeTransferFrom(borrower_, vault, t.tokenId);
            require(IERC721(t.collection).ownerOf(t.tokenId) == vault, "EXACT_MINER_LOCK");
        } else {
            uint256 beforeBorrower = IERC1155(t.collection).balanceOf(borrower_, t.tokenId);
            IERC1155(t.collection).safeTransferFrom(borrower_, vault, t.tokenId, t.quantity, "");
            require(beforeBorrower - IERC1155(t.collection).balanceOf(borrower_, t.tokenId) == t.quantity && IERC1155(t.collection).balanceOf(vault, t.tokenId) == t.quantity, "EXACT_SHARE_LOCK");
        }
        require(DirectMinerLoanVault(vault).received(), "CALLBACK_REQUIRED");
    }
    function _pull(IERC20 token, address from, address to, uint256 amount) private {
        uint256 beforeFrom = token.balanceOf(from); uint256 beforeTo = token.balanceOf(to);
        token.safeTransferFrom(from, to, amount);
        require(beforeFrom - token.balanceOf(from) == amount && token.balanceOf(to) - beforeTo == amount, "EXACT_PAYMENT");
    }
    function _activate(uint256 id, address lender_) private {
        Loan storage r = loans[id]; r.lender = lender_; r.status = Status.Active;
        r.originalDueAt = uint64(block.timestamp + r.terms.duration); r.dueAt = r.originalDueAt;
        emit Funded(id, lender_, r.dueAt);
    }
    function request(Terms calldata t) external nonReentrant returns (uint256 id) {
        _validate(t); id = nextLoan++; address vault = _lock(msg.sender, t);
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), id, msg.sender, vault, t));
        loans[id] = Loan(msg.sender, address(0), vault, t, digest, t.repayment, 0, 0, Status.Requested, false);
        emit Requested(id, msg.sender, vault, digest);
    }
    function fund(uint256 id, bytes32 expectedTermsHash) external nonReentrant {
        Loan storage r = loans[id]; require(r.status == Status.Requested && msg.sender != r.borrower && r.termsHash == expectedTermsHash, "REVIEWED_OPEN_REQUEST");
        _validate(r.terms); DirectMinerLoanVault(r.vault).assertHeld(); _activate(id, msg.sender);
        _pull(IERC20(r.terms.loanToken), msg.sender, r.borrower, r.terms.principal);
    }
    function cancelRequest(uint256 id) external nonReentrant {
        Loan storage r = loans[id]; require(r.status == Status.Requested && r.borrower == msg.sender, "BORROWER_REQUEST_ONLY");
        r.status = Status.Cancelled; DirectMinerLoanVault(r.vault).release(r.borrower); emit RequestCancelled(id);
    }
    function createLendOffer(Terms calldata t) external nonReentrant returns (uint256 id) {
        _validate(t); id = nextOffer++; address vault = Clones.clone(fundingImplementation);
        DirectMinerLoanFundingVault(vault).initialize(msg.sender, t.loanToken, t.principal);
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), id, msg.sender, vault, t));
        offers[id] = Offer(msg.sender, vault, t, digest, OfferStatus.Open, 0);
        _pull(IERC20(t.loanToken), msg.sender, vault, t.principal); emit Offered(id, msg.sender, vault, digest);
    }
    function cancelOffer(uint256 id) external nonReentrant {
        Offer storage r = offers[id]; require(r.status == OfferStatus.Open && r.lender == msg.sender, "LENDER_OPEN_OFFER_ONLY");
        r.status = OfferStatus.Cancelled; DirectMinerLoanFundingVault(r.vault).refund(); emit OfferClosed(id, false, 0);
    }
    function takeOffer(uint256 id, bytes32 expectedTermsHash) external nonReentrant returns (uint256 loanId) {
        Offer storage r = offers[id]; require(r.status == OfferStatus.Open && msg.sender != r.lender && r.termsHash == expectedTermsHash, "REVIEWED_OPEN_OFFER");
        _validate(r.terms); loanId = nextLoan++; address vault = _lock(msg.sender, r.terms);
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), loanId, msg.sender, vault, r.terms));
        loans[loanId] = Loan(msg.sender, r.lender, vault, r.terms, digest, r.terms.repayment, 0, 0, Status.Requested, false);
        r.status = OfferStatus.Matched; r.loanId = loanId; _activate(loanId, r.lender);
        DirectMinerLoanFundingVault(r.vault).pay(msg.sender); emit OfferClosed(id, true, loanId);
    }
    function withdrawFundingExcess(uint256 id) external nonReentrant {
        Offer storage r = offers[id]; require(r.lender == msg.sender && (r.status == OfferStatus.Cancelled || r.status == OfferStatus.Matched), "CLOSED_LENDER_ONLY");
        DirectMinerLoanFundingVault(r.vault).sweep();
    }
    function renew(uint256 id, uint64 expectedDueAt, uint256 expectedRepayment) external nonReentrant {
        Loan storage r = loans[id]; require(r.status == Status.Active && r.borrower == msg.sender && r.terms.allowRenewal && !r.renewed, "ONE_PREAUTHORIZED_RENEWAL");
        uint64 due = uint64(uint256(r.originalDueAt) + r.terms.duration);
        uint256 repayment = r.terms.repayment + (r.terms.repayment - r.terms.principal);
        require(due == expectedDueAt && repayment == expectedRepayment, "REVIEWED_RENEWAL");
        r.renewed = true; r.dueAt = due; r.repayment = repayment; emit Renewed(id, due, repayment);
    }
    // Repayment does not depend on mining availability. Borrower can retry asset
    // delivery separately without accruing further interest after this succeeds.
    function repay(uint256 id, uint256 expectedRepayment) external nonReentrant {
        Loan storage r = loans[id]; require(r.status == Status.Active && r.borrower == msg.sender && r.repayment == expectedRepayment && block.timestamp < foreclosureAt(id), "REVIEWED_REPAYMENT_BEFORE_DELIVERY");
        r.status = Status.Repaid; _pull(IERC20(r.terms.loanToken), msg.sender, address(this), r.repayment);
        _payOrCredit(r.lender, r.terms.loanToken, r.repayment);
        require(IERC20(r.terms.loanToken).balanceOf(address(this)) >= liabilities[r.terms.loanToken], "FUNDED_PROCEEDS");
        emit Repaid(id, r.repayment);
        // The immutable legacy ledger requires 1.4m + 160k per holder remaining
        // BEFORE its distribution. Reserve for all 20 holders and bounded dust
        // settlement, not just the cheaper native-NFT return. Unused gas is not
        // consumed; clients must simulate this whole success path explicitly.
        uint256 returnGas = r.terms.kind == 1 ? 12000000 : 1800000;
        require(gasleft() >= returnGas + 200000, "RETURN_GAS_RESERVE");
        try DirectMinerLoanVault(r.vault).release{gas:returnGas}(r.borrower) { emit CollateralReleased(id, r.borrower, false); }
        catch { emit CollateralReturnDeferred(id, r.borrower); }
    }
    function withdrawCollateral(uint256 id) external nonReentrant {
        Loan storage r = loans[id]; require(r.status == Status.Repaid && r.borrower == msg.sender, "REPAID_BORROWER_ONLY");
        DirectMinerLoanVault(r.vault).release(r.borrower); emit CollateralReleased(id, r.borrower, false);
    }
    function foreclose(uint256 id) external nonReentrant {
        Loan storage r = loans[id]; require(r.status == Status.Active && r.lender == msg.sender && block.timestamp >= foreclosureAt(id), "LENDER_AFTER_3_DAYS");
        r.status = Status.Delivered; DirectMinerLoanVault(r.vault).release(r.lender); emit CollateralReleased(id, r.lender, true);
    }
    event PaidDirect(address indexed user, address indexed token, uint256 amount);
    event PaymentDeferred(address indexed user, address indexed token, uint256 amount);
    event CollateralReturnDeferred(uint256 indexed id, address indexed borrower);
    function payDirect(address token, address recipient, uint256 amount) external {
        require(msg.sender == address(this), "SELF_ONLY");
        uint256 beforeOwn = IERC20(token).balanceOf(address(this));
        uint256 beforeTo = IERC20(token).balanceOf(recipient);
        IERC20(token).safeTransfer(recipient, amount);
        require(beforeOwn - IERC20(token).balanceOf(address(this)) == amount && IERC20(token).balanceOf(recipient) - beforeTo == amount, "EXACT_DIRECT_PAYMENT");
    }
    function _payOrCredit(address user, address token, uint256 amount) private {
        require(amount > 0 && gasleft() >= 220000, "PAYMENT_GAS_RESERVE");
        try this.payDirect{gas:150000}(token, user, amount) { emit PaidDirect(user, token, amount); }
        catch { proceeds[user][token] += amount; liabilities[token] += amount; emit PaymentDeferred(user, token, amount); }
    }
    function withdrawProceeds(address token) external nonReentrant returns (uint256 amount) {
        require(token == address(bem) || token == address(usdt), "SETTLEMENT_TOKEN_ONLY");
        amount = proceeds[msg.sender][token]; require(amount > 0 && IERC20(token).balanceOf(address(this)) >= liabilities[token], "FUNDED_PROCEEDS");
        proceeds[msg.sender][token] = 0; liabilities[token] -= amount;
        uint256 beforeTo = IERC20(token).balanceOf(msg.sender); uint256 beforeOwn = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransfer(msg.sender, amount);
        require(IERC20(token).balanceOf(msg.sender) - beforeTo == amount && beforeOwn - IERC20(token).balanceOf(address(this)) == amount, "EXACT_PROCEEDS");
        emit Withdrawn(msg.sender, token, amount);
    }
    function retryProceeds(address user, address token) external nonReentrant returns (bool paid) {
        require(token == address(bem) || token == address(usdt), "SETTLEMENT_TOKEN_ONLY");
        uint256 amount = proceeds[user][token]; if (amount == 0) return false;
        require(IERC20(token).balanceOf(address(this)) >= liabilities[token], "FUNDED_PROCEEDS");
        proceeds[user][token] = 0; liabilities[token] -= amount;
        _payOrCredit(user, token, amount); paid = proceeds[user][token] == 0;
        if (paid) emit Withdrawn(user, token, amount);
    }
    function retryCollateral(uint256 id) external nonReentrant {
        Loan storage r = loans[id]; require(r.status == Status.Repaid && r.borrower != address(0), "REPAID_BORROWER_ONLY");
        DirectMinerLoanVault(r.vault).release(r.borrower); emit CollateralReleased(id, r.borrower, false);
    }
}
