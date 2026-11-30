// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/proxy/Clones.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";

interface ILoanH is IERC20 {
    function bem() external view returns (address);
    function paused() external view returns (bool);
    function lossEpoch() external view returns (uint256);
    function claimEpochs(uint256[] calldata ids, address recipient) external returns (uint256);
}

interface IBemCollateralOracle {
    function bem() external view returns (address);
    function usdt() external view returns (address);
    // USDT uses 18 decimals, BEM input uses 8. Must revert if price/depth/security validation fails.
    function quote(uint256 bemAmount) external view returns (uint256 usdtValue, uint64 observedAt);
}

/// @notice One immutable-beneficiary collateral account per request. No administrator or arbitrary call.
/// Historical H rewards always belong to the borrower, including cash arriving after collateral delivery.
contract P2PCollateralVault is ReentrancyGuard {
    using SafeERC20 for IERC20;
    address public immutable lending;
    ILoanH public immutable h;
    IERC20 public collateral;
    address public borrower;
    bool public released;

    constructor(address lending_, address h_) { lending = lending_; h = ILoanH(h_); }
    function initialize(address borrower_, address collateral_) external {
        require(msg.sender == lending && borrower == address(0) && borrower_ != address(0), "INITIALIZE_ONCE");
        borrower = borrower_; collateral = IERC20(collateral_);
    }
    function release(address recipient) external nonReentrant returns (uint256 amount) {
        require(msg.sender == lending && !released && borrower != address(0), "LENDING_ONLY_ONCE");
        require(recipient != address(0) && recipient != address(this) && recipient != lending, "BAD_COLLATERAL_RECIPIENT");
        amount = collateral.balanceOf(address(this));
        released = true;
        if (amount > 0) {
            uint256 before_ = collateral.balanceOf(recipient);
            collateral.safeTransfer(recipient, amount);
            require(collateral.balanceOf(address(this)) == 0 && collateral.balanceOf(recipient) - before_ == amount, "NON_EXACT_COLLATERAL");
        }
    }
    function claimHistoricalRewards(uint256[] calldata ids) external nonReentrant returns (uint256) {
        require(address(collateral) == address(h) && borrower != address(0), "H_COLLATERAL_ONLY");
        return h.claimEpochs(ids, borrower);
    }
}

/// @notice Segregated prefunded principal for ONE lender offer, never repayment or shared pool cash.
/// The parent is the only caller; it exposes lender-only refunds and closed-account excess withdrawals.
contract P2PFundingVault is ReentrancyGuard {
    using SafeERC20 for IERC20;
    address public immutable lending;
    address public lender;
    IERC20 public token;
    uint256 public principal;
    bool public closed;

    constructor(address lending_) { lending = lending_; }
    function initialize(address lender_, address token_, uint256 principal_) external {
        require(msg.sender == lending && lender == address(0) && lender_ != address(0) && principal_ > 0, "INITIALIZE_ONCE");
        lender = lender_; token = IERC20(token_); principal = principal_;
    }
    function _send(address recipient, uint256 amount) private {
        require(recipient != address(0) && recipient != address(this) && recipient != lending, "BAD_FUNDING_RECIPIENT");
        if (amount == 0) return;
        uint256 beforeOwn = token.balanceOf(address(this)); uint256 beforeRecipient = token.balanceOf(recipient);
        token.safeTransfer(recipient, amount);
        require(beforeOwn - token.balanceOf(address(this)) == amount && token.balanceOf(recipient) - beforeRecipient == amount, "NON_EXACT_FUNDING_DELIVERY");
    }
    function payPrincipal(address borrower_) external nonReentrant {
        require(msg.sender == lending && lender != address(0) && !closed, "LENDING_ONLY_ONCE");
        require(token.balanceOf(address(this)) >= principal, "PRINCIPAL_DEFICIT");
        closed = true; _send(borrower_, principal);
    }
    function refund(address recipient) external nonReentrant returns (uint256 amount) {
        require(msg.sender == lending && lender != address(0) && !closed, "LENDING_ONLY_ONCE");
        closed = true; amount = token.balanceOf(address(this)); _send(recipient, amount);
    }
    function sweepClosed(address recipient) external nonReentrant returns (uint256 amount) {
        require(msg.sender == lending && lender != address(0) && closed, "CLOSED_FUNDING_ONLY");
        amount = token.balanceOf(address(this)); require(amount > 0, "NO_FUNDING_EXCESS"); _send(recipient, amount);
    }
}

/// @notice Candidate fixed-term, one-borrower/one-lender loans; no pooled lending or platform fee.
/// BEM-backed principal uses an immutable checked oracle; H valuation is not lending authority.
/// Allowed pairs: H/USDT, H/BEM, BEM/USDT. USDT and BEM contracts are immutable deployment bindings.
/// No production deployment approval is implied: integration with the final H pool remains mandatory.
contract HashrateP2PLending is ReentrancyGuard {
    using SafeERC20 for IERC20;
    uint256 public constant GRACE = 3 days;
    uint256 public constant MAX_TERM = 365 days;
    uint256 public constant MAX_OFFER_LIFE = 90 days;
    uint256 public constant BEM_MAX_LTV_BPS = 6000;
    uint256 public constant PRICE_MAX_AGE = 5 minutes;
    ILoanH public immutable h;
    IERC20 public immutable bem;
    IERC20 public immutable usdt;
    IBemCollateralOracle public immutable bemOracle;
    address public immutable vaultImplementation;
    address public immutable fundingVaultImplementation;
    uint256 public nextLoan = 1;
    uint256 public nextLendOffer = 1;

    enum Status { Unknown, Requested, Active, Repaid, Defaulted, Cancelled }
    enum DisplayState { Unknown, Requested, ExpiredRequest, Active, Overdue, Foreclosable, Repaid, Defaulted, Cancelled }
    struct Terms {
        address collateralToken;
        address loanToken;
        uint256 collateralAmount;
        uint256 principal;
        uint256 repayment;
        uint64 duration;
        uint64 offerExpiry;
        uint256 expectedLossEpoch;
    }
    struct Loan {
        address borrower;
        address lender;
        address vault;
        address collateralToken;
        address loanToken;
        uint256 originalCollateral;
        uint256 principal;
        uint256 repayment;
        uint256 lossEpochAtRequest;
        uint64 duration;
        uint64 offerExpiry;
        uint64 dueAt;
        Status status;
        bytes32 termsHash;
    }
    struct Renewal { uint256 nonce; uint256 repayment; uint64 dueAt; uint64 validUntil; }
    enum OfferStatus { Unknown, Open, Matched, Cancelled }
    enum OfferDisplayState { Unknown, Open, Expired, Matched, Cancelled }
    struct LendOffer {
        address lender;
        address fundingVault;
        Terms terms;
        bytes32 termsHash;
        OfferStatus status;
        uint256 loanId;
    }
    mapping(uint256 => Loan) public loans;
    mapping(uint256 => LendOffer) private lenderOffers;
    mapping(uint256 => uint256) public loanOriginOffer;
    mapping(uint256 => Renewal) public renewals;
    mapping(address => mapping(address => uint256)) public proceeds;
    mapping(address => uint256) public liabilities;

    event Requested(uint256 indexed id, address indexed borrower, address indexed vault, bytes32 termsHash);
    event Funded(uint256 indexed id, address indexed lender, uint256 collateralNow, uint256 principal, uint256 dueAt);
    event Repaid(uint256 indexed id, uint256 amount);
    event Foreclosed(uint256 indexed id, address indexed recipient, uint256 actualCollateral);
    event Cancelled(uint256 indexed id, uint256 actualCollateral);
    event CollateralWithdrawn(uint256 indexed id, address indexed recipient, uint256 amount);
    event RenewalProposed(uint256 indexed id, uint256 nonce, uint256 dueAt, uint256 repayment, uint256 validUntil);
    event RenewalAccepted(uint256 indexed id, uint256 nonce, uint256 dueAt, uint256 repayment);
    event RenewalCancelled(uint256 indexed id, uint256 nonce);
    event ProceedsWithdrawn(address indexed lender, address indexed token, address recipient, uint256 amount);
    event LendOffered(uint256 indexed id, address indexed lender, address indexed fundingVault, bytes32 termsHash);
    event LendOfferCancelled(uint256 indexed id, address indexed recipient, uint256 actualRefund);
    event LendOfferMatched(uint256 indexed id, uint256 indexed loanId, address indexed borrower);
    event FundingExcessWithdrawn(uint256 indexed id, address indexed recipient, uint256 amount);

    constructor(address h_, address usdt_, address bemOracle_) {
        require(h_.code.length > 0 && usdt_.code.length > 0, "BAD_LOAN_BINDINGS");
        h = ILoanH(h_); bem = IERC20(ILoanH(h_).bem()); usdt = IERC20(usdt_);
        require(address(bem).code.length > 0 && address(bem) != usdt_ && h_ != usdt_ && h_ != address(bem), "DISTINCT_TOKENS_REQUIRED");
        require(IERC20Metadata(h_).decimals() == 18 && IERC20Metadata(address(bem)).decimals() == 8 && IERC20Metadata(usdt_).decimals() == 18, "TOKEN_DECIMALS");
        // An absent production oracle DISABLES BEM-backed borrowing. Never fall back to UI prices.
        if (bemOracle_ != address(0)) {
            require(bemOracle_.code.length > 0 && IBemCollateralOracle(bemOracle_).bem() == address(bem) && IBemCollateralOracle(bemOracle_).usdt() == usdt_, "BAD_ORACLE_BINDINGS");
        }
        bemOracle = IBemCollateralOracle(bemOracle_);
        vaultImplementation = address(new P2PCollateralVault(address(this), h_));
        fundingVaultImplementation = address(new P2PFundingVault(address(this)));
    }
    function maximumBemLoan(uint256 amount) public view returns (uint256 maximumPrincipal, uint256 value, uint64 observedAt) {
        require(address(bemOracle) != address(0) && amount > 0, "BEM_PRICE_UNAVAILABLE");
        (value, observedAt) = bemOracle.quote{gas:200000}(amount);
        require(value > 0 && observedAt <= block.timestamp && block.timestamp - observedAt <= PRICE_MAX_AGE, "BEM_PRICE_STALE_OR_INVALID");
        maximumPrincipal = Math.mulDiv(value, BEM_MAX_LTV_BPS, 10000);
    }
    function _checkBemLTV(uint256 collateralAmount, uint256 principal) private view {
        (uint256 maximum,,) = maximumBemLoan(collateralAmount);
        require(principal <= maximum, "BEM_LOAN_EXCEEDS_60_PERCENT");
    }
    function validPair(address collateralToken, address loanToken) public view returns (bool) {
        return (collateralToken == address(h) && (loanToken == address(usdt) || loanToken == address(bem)))
            || (collateralToken == address(bem) && loanToken == address(usdt));
    }
    function foreclosureAt(uint256 id) public view returns (uint256) { return uint256(loans[id].dueAt) + GRACE; }
    function collateralNow(uint256 id) public view returns (uint256) {
        Loan storage loan = loans[id]; require(loan.status != Status.Unknown, "UNKNOWN_LOAN");
        return IERC20(loan.collateralToken).balanceOf(loan.vault);
    }
    function displayState(uint256 id) external view returns (DisplayState) {
        Loan storage loan = loans[id];
        if (loan.status == Status.Requested) return block.timestamp >= loan.offerExpiry ? DisplayState.ExpiredRequest : DisplayState.Requested;
        if (loan.status == Status.Active) {
            if (block.timestamp >= foreclosureAt(id)) return DisplayState.Foreclosable;
            return block.timestamp >= loan.dueAt ? DisplayState.Overdue : DisplayState.Active;
        }
        if (loan.status == Status.Repaid) return DisplayState.Repaid;
        if (loan.status == Status.Defaulted) return DisplayState.Defaulted;
        if (loan.status == Status.Cancelled) return DisplayState.Cancelled;
        return DisplayState.Unknown;
    }
    function _pullExact(IERC20 token, address from, uint256 amount) private {
        uint256 beforeOwn = token.balanceOf(address(this)); uint256 beforeFrom = token.balanceOf(from);
        token.safeTransferFrom(from, address(this), amount);
        require(token.balanceOf(address(this)) - beforeOwn == amount && beforeFrom - token.balanceOf(from) == amount, "NON_EXACT_PAYMENT");
    }
    function _sendExact(IERC20 token, address to, uint256 amount) private {
        require(to != address(0) && to != address(this), "BAD_PAYMENT_RECIPIENT");
        uint256 beforeOwn = token.balanceOf(address(this)); uint256 beforeTo = token.balanceOf(to);
        token.safeTransfer(to, amount);
        require(beforeOwn - token.balanceOf(address(this)) == amount && token.balanceOf(to) - beforeTo == amount, "NON_EXACT_DELIVERY");
    }
    function _validateTerms(Terms memory terms) private view {
        require(validPair(terms.collateralToken, terms.loanToken), "UNSUPPORTED_PAIR");
        require(terms.collateralAmount > 0 && terms.principal > 0 && terms.repayment >= terms.principal, "BAD_AMOUNTS");
        require(terms.duration > 0 && terms.duration <= MAX_TERM && terms.offerExpiry > block.timestamp && terms.offerExpiry <= block.timestamp + MAX_OFFER_LIFE, "BAD_TERM");
        if (terms.collateralToken == address(h)) require(!h.paused() && terms.expectedLossEpoch == h.lossEpoch(), "H_REVIEW_REQUIRED");
        else { require(terms.expectedLossEpoch == 0, "BEM_HAS_NO_H_EPOCH"); _checkBemLTV(terms.collateralAmount, terms.principal); }
    }
    function _lockCollateral(address borrower_, address collateral_, uint256 amount) private returns (address vault) {
        vault = Clones.clone(vaultImplementation);
        P2PCollateralVault(vault).initialize(borrower_, collateral_);
        IERC20 token = IERC20(collateral_);
        uint256 beforeVault = token.balanceOf(vault); uint256 beforeBorrower = token.balanceOf(borrower_);
        token.safeTransferFrom(borrower_, vault, amount);
        // An unsolicited prefund at the predictable CREATE address cannot block a fresh order.
        require(token.balanceOf(vault) - beforeVault == amount && beforeBorrower - token.balanceOf(borrower_) == amount, "NON_EXACT_COLLATERAL");
    }
    function request(Terms calldata terms) external nonReentrant returns (uint256 id) {
        _validateTerms(terms);
        id = nextLoan++;
        address vault = _lockCollateral(msg.sender, terms.collateralToken, terms.collateralAmount);
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), id, msg.sender, vault, terms));
        loans[id] = Loan(msg.sender, address(0), vault, terms.collateralToken, terms.loanToken, terms.collateralAmount,
            terms.principal, terms.repayment, terms.expectedLossEpoch, terms.duration, terms.offerExpiry, 0, Status.Requested, digest);
        emit Requested(id, msg.sender, vault, digest);
    }
    function lendOffer(uint256 id) external view returns (LendOffer memory) { return lenderOffers[id]; }
    function lendOfferState(uint256 id) external view returns (OfferDisplayState) {
        LendOffer storage offer = lenderOffers[id];
        if (offer.status == OfferStatus.Open) return block.timestamp >= offer.terms.offerExpiry ? OfferDisplayState.Expired : OfferDisplayState.Open;
        if (offer.status == OfferStatus.Matched) return OfferDisplayState.Matched;
        if (offer.status == OfferStatus.Cancelled) return OfferDisplayState.Cancelled;
        return OfferDisplayState.Unknown;
    }
    function lendOfferCash(uint256 id) public view returns (uint256) {
        LendOffer storage offer = lenderOffers[id]; require(offer.status != OfferStatus.Unknown, "UNKNOWN_LEND_OFFER");
        return IERC20(offer.terms.loanToken).balanceOf(offer.fundingVault);
    }
    function createLendOffer(Terms calldata terms) external nonReentrant returns (uint256 id) {
        _validateTerms(terms);
        id = nextLendOffer++;
        address account = Clones.clone(fundingVaultImplementation);
        P2PFundingVault(account).initialize(msg.sender, terms.loanToken, terms.principal);
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), id, msg.sender, account, terms));
        lenderOffers[id] = LendOffer(msg.sender, account, terms, digest, OfferStatus.Open, 0);
        IERC20 token = IERC20(terms.loanToken);
        uint256 beforeOwn = token.balanceOf(account); uint256 beforeLender = token.balanceOf(msg.sender);
        token.safeTransferFrom(msg.sender, account, terms.principal);
        require(token.balanceOf(account) - beforeOwn == terms.principal && beforeLender - token.balanceOf(msg.sender) == terms.principal, "NON_EXACT_OFFER_FUNDING");
        emit LendOffered(id, msg.sender, account, digest);
    }
    function cancelLendOffer(uint256 id, address recipient) external nonReentrant {
        LendOffer storage offer = lenderOffers[id];
        require(offer.status == OfferStatus.Open && msg.sender == offer.lender, "LENDER_OPEN_OFFER_ONLY");
        offer.status = OfferStatus.Cancelled;
        uint256 amount = P2PFundingVault(offer.fundingVault).refund(recipient);
        emit LendOfferCancelled(id, recipient, amount);
    }
    function takeLendOffer(uint256 offerId, bytes32 expectedTermsHash, uint256 maximumCollateral) external nonReentrant returns (uint256 id) {
        LendOffer storage offer = lenderOffers[offerId]; Terms memory terms = offer.terms;
        require(offer.status == OfferStatus.Open && block.timestamp < terms.offerExpiry && msg.sender != offer.lender, "OFFER_NOT_TAKEABLE");
        require(expectedTermsHash == offer.termsHash && maximumCollateral > 0 && terms.collateralAmount <= maximumCollateral, "OFFER_TERMS_OR_COLLATERAL_LIMIT");
        _validateTerms(terms); // Fresh H epoch / pause and BEM's CURRENT 60% cap at settlement.
        require(lendOfferCash(offerId) >= terms.principal, "PRINCIPAL_DEFICIT");
        id = nextLoan++; offer.status = OfferStatus.Matched; offer.loanId = id; loanOriginOffer[id] = offerId;
        address vault = _lockCollateral(msg.sender, terms.collateralToken, terms.collateralAmount);
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), id, msg.sender, vault, terms));
        loans[id] = Loan(msg.sender, offer.lender, vault, terms.collateralToken, terms.loanToken, terms.collateralAmount,
            terms.principal, terms.repayment, terms.expectedLossEpoch, terms.duration, terms.offerExpiry,
            uint64(block.timestamp + terms.duration), Status.Active, digest);
        // Exact prefunded principal; revoking the lender's allowance cannot invalidate an open offer.
        P2PFundingVault(offer.fundingVault).payPrincipal(msg.sender);
        emit Requested(id, msg.sender, vault, digest);
        emit Funded(id, offer.lender, IERC20(terms.collateralToken).balanceOf(vault), terms.principal, loans[id].dueAt);
        emit LendOfferMatched(offerId, id, msg.sender);
    }
    function withdrawFundingExcess(uint256 id, address recipient) external nonReentrant returns (uint256 amount) {
        LendOffer storage offer = lenderOffers[id];
        require(msg.sender == offer.lender && (offer.status == OfferStatus.Matched || offer.status == OfferStatus.Cancelled), "LENDER_CLOSED_OFFER_ONLY");
        amount = P2PFundingVault(offer.fundingVault).sweepClosed(recipient);
        emit FundingExcessWithdrawn(id, recipient, amount);
    }
    function cancel(uint256 id, address recipient) external nonReentrant {
        Loan storage loan = loans[id];
        require(loan.status == Status.Requested && msg.sender == loan.borrower, "BORROWER_REQUEST_ONLY");
        loan.status = Status.Cancelled;
        uint256 actual = P2PCollateralVault(loan.vault).release(recipient);
        emit Cancelled(id, actual);
    }
    function fund(uint256 id, bytes32 expectedTermsHash, uint256 minimumCollateral) external nonReentrant {
        Loan storage loan = loans[id];
        require(loan.status == Status.Requested && block.timestamp < loan.offerExpiry && msg.sender != loan.borrower, "NOT_FUNDABLE");
        require(expectedTermsHash == loan.termsHash && minimumCollateral > 0, "TERMS_CHANGED_OR_NO_LIMIT");
        if (loan.collateralToken == address(h)) require(!h.paused() && h.lossEpoch() == loan.lossEpochAtRequest, "H_REVIEW_REQUIRED");
        uint256 actual = collateralNow(id);
        require(actual >= minimumCollateral && actual >= loan.originalCollateral, "COLLATERAL_CHANGED");
        if (loan.collateralToken == address(bem)) _checkBemLTV(actual, loan.principal);
        loan.lender = msg.sender; loan.dueAt = uint64(block.timestamp + loan.duration); loan.status = Status.Active;
        IERC20 token = IERC20(loan.loanToken);
        _pullExact(token, msg.sender, loan.principal); _sendExact(token, loan.borrower, loan.principal);
        require(token.balanceOf(address(this)) >= liabilities[loan.loanToken], "PROCEEDS_DEFICIT");
        emit Funded(id, msg.sender, actual, loan.principal, loan.dueAt);
    }
    /// @notice Full fixed contractual repayment only. No compounding, late penalty, platform cut or partial repayment.
    /// Records repayment without requiring H to be transferable, so H pauses do not force an avoidable default.
    function repay(uint256 id, uint256 expectedRepayment) external nonReentrant {
        Loan storage loan = loans[id];
        require(loan.status == Status.Active && msg.sender == loan.borrower && block.timestamp < foreclosureAt(id), "NOT_REPAYABLE");
        require(expectedRepayment == loan.repayment, "REPAYMENT_CHANGED");
        loan.status = Status.Repaid; delete renewals[id];
        _pullExact(IERC20(loan.loanToken), msg.sender, expectedRepayment);
        proceeds[loan.lender][loan.loanToken] += expectedRepayment; liabilities[loan.loanToken] += expectedRepayment;
        emit Repaid(id, expectedRepayment);
    }
    function withdrawCollateral(uint256 id, address recipient) external nonReentrant {
        Loan storage loan = loans[id];
        require(loan.status == Status.Repaid && msg.sender == loan.borrower, "REPAID_BORROWER_ONLY");
        uint256 amount = P2PCollateralVault(loan.vault).release(recipient);
        emit CollateralWithdrawn(id, recipient, amount);
    }
    /// @notice Default closes the entire debt and delivers only the remaining collateral. No second claim for principal.
    function foreclose(uint256 id, address recipient) external nonReentrant {
        Loan storage loan = loans[id];
        require(loan.status == Status.Active && msg.sender == loan.lender && block.timestamp >= foreclosureAt(id), "NOT_FORECLOSABLE");
        loan.status = Status.Defaulted; delete renewals[id];
        uint256 actual = P2PCollateralVault(loan.vault).release(recipient);
        emit Foreclosed(id, recipient, actual);
    }
    function proposeRenewal(uint256 id, uint64 newDueAt, uint256 newRepayment, uint64 validUntil) external nonReentrant {
        Loan storage loan = loans[id];
        require(loan.status == Status.Active && msg.sender == loan.borrower && block.timestamp < foreclosureAt(id), "BORROWER_ACTIVE_ONLY");
        require(newDueAt > loan.dueAt && newDueAt > block.timestamp && newDueAt <= block.timestamp + MAX_TERM, "BAD_RENEWAL_TERM");
        require(newRepayment >= loan.principal && validUntil > block.timestamp && validUntil <= foreclosureAt(id), "BAD_RENEWAL_OFFER");
        uint256 nonce = renewals[id].nonce + 1;
        renewals[id] = Renewal(nonce, newRepayment, newDueAt, validUntil);
        emit RenewalProposed(id, nonce, newDueAt, newRepayment, validUntil);
    }
    function cancelRenewal(uint256 id) external nonReentrant {
        Loan storage loan = loans[id]; require(loan.status == Status.Active && msg.sender == loan.borrower, "BORROWER_ACTIVE_ONLY");
        Renewal storage renewal = renewals[id]; renewal.nonce++; renewal.validUntil = 0;
        emit RenewalCancelled(id, renewal.nonce);
    }
    function acceptRenewal(uint256 id, uint256 nonce, uint64 expectedDueAt, uint256 expectedRepayment) external nonReentrant {
        Loan storage loan = loans[id]; Renewal storage renewal = renewals[id];
        require(loan.status == Status.Active && msg.sender == loan.lender && block.timestamp < foreclosureAt(id), "LENDER_ACTIVE_ONLY");
        require(nonce == renewal.nonce && block.timestamp < renewal.validUntil && expectedDueAt == renewal.dueAt && expectedRepayment == renewal.repayment && renewal.dueAt > block.timestamp, "STALE_RENEWAL");
        if (loan.collateralToken == address(bem)) _checkBemLTV(collateralNow(id), loan.principal);
        loan.dueAt = renewal.dueAt; loan.repayment = renewal.repayment; renewal.validUntil = 0;
        emit RenewalAccepted(id, nonce, loan.dueAt, loan.repayment);
    }
    function withdrawProceeds(address tokenAddress, address recipient) external nonReentrant returns (uint256 amount) {
        require(tokenAddress == address(usdt) || tokenAddress == address(bem), "UNSUPPORTED_TOKEN");
        amount = proceeds[msg.sender][tokenAddress]; require(amount > 0, "NO_PROCEEDS");
        IERC20 token = IERC20(tokenAddress);
        require(token.balanceOf(address(this)) >= liabilities[tokenAddress], "PROCEEDS_DEFICIT");
        proceeds[msg.sender][tokenAddress] = 0; liabilities[tokenAddress] -= amount;
        _sendExact(token, recipient, amount);
        emit ProceedsWithdrawn(msg.sender, tokenAddress, recipient, amount);
    }
}
