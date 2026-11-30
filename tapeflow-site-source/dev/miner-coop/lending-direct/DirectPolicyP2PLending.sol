// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "hashpool-next/HashrateP2PLending.sol";
import "hashpool-next/P2PSettlementMath.sol";

error INITIALIZE_ONCE();
error BAD_RECIPIENT();
error EXACT_COLLATERAL();
error PARENT_OPEN_ONLY();
error PARTIAL_AMOUNT();
error H_ONLY();
error TOKEN_BINDINGS();
error DISTINCT_TOKENS();
error TOKEN_DECIMALS();
error RISK_TIMINGS();
error CAPACITY_AND_SLIPPAGE();
error ADAPTER_CODE();
error ADAPTER_BINDINGS();
error UNKNOWN_LOAN();
error INVALID_PRICE();
error NO_ADMISSION_ORACLE();
error NO_RISK_ORACLE();
error RISK_PRICE_ORDER();
error H_REVIEW_REQUIRED();
error BEM_RISK_OR_CAPACITY();
error INITIAL_60_PERCENT();
error EXACT_PAYMENT();
error SELF_ONLY();
error PAYMENT_GAS_RESERVE();
error NOT_FUNDABLE();
error REVIEWED_TERMS();
error COLLATERAL_MINIMUM();
error CREDIT_DEFICIT();
error BORROWER_REQUEST_ONLY();
error EXACT_FUNDING();
error LENDER_OPEN_OFFER();
error NOT_TAKEABLE();
error LENDER_CLOSED_OFFER();
error BEM_BORROWER_ONLY();
error WITHDRAW_65_PERCENT();
error RISK_GAS_RESERVE();
error ACTIVE_BEM_ONLY();
error ONE_PREAUTHORIZED_RENEWAL();
error REVIEWED_RENEWAL();
error NOT_REPAYABLE();
error REVIEWED_REPAYMENT();
error RETURN_GAS_RESERVE();
error REPAID_BORROWER();
error SWAP_REVIEW_LIMITS();
error MINIMUM_SWAP_OUTPUT();
error EXACT_SWAP_ACCOUNTING();
error RISK_NOT_CONFIRMED();
error LENDER_AFTER_GRACE();
error CREDIT_TOKEN();
error NO_FUNDED_CREDIT();
interface ILegacyBemExposure { function activeBemPrincipal() external view returns (uint256); }
error SETTLEMENT_TOKEN_ONLY();

interface IPolicyRiskPrices {
    function bem() external view returns (address);
    function usdt() external view returns (address);
    // Prices MUST be computed by immutable on-chain sources, not operator-supplied valuations.
    // minimumValue: conservative admission/withdrawal/warning value.
    // maximumValue: maximum of validated slow, recent and spot valuations; ALL must be risky.
    function riskQuote(uint256 bemAmount) external view returns (uint256 minimumValue, uint256 maximumValue, uint64 observedAt);
}
interface IPolicyBemSwap {
    function bem() external view returns (address);
    function usdt() external view returns (address);
    // Pull exactly amount BEM from caller and return all real USDT output to caller, no arbitrary recipient.
    function swapAll(uint256 amount, uint256 minimumUsdt, uint256 deadline) external returns (uint256);
}

/// @notice Per-loan collateral, not shared principal or repayment cash. No administrator.
contract DirectPolicyCollateralVault is ReentrancyGuard {
    using SafeERC20 for IERC20;
    address public immutable lending;
    ILoanH public immutable h;
    IERC20 public collateral;
    address public borrower;
    bool public released;
    constructor(address lending_, address h_) { lending = lending_; h = ILoanH(h_); }
    function initialize(address borrower_, address token_) external {
        if (!(msg.sender == lending && borrower == address(0) && borrower_ != address(0))) revert INITIALIZE_ONCE();
        borrower = borrower_; collateral = IERC20(token_);
    }
    function _send(address recipient, uint256 amount) private {
        if (!(recipient != address(0) && recipient != address(this))) revert BAD_RECIPIENT();
        uint256 beforeOwn = collateral.balanceOf(address(this)); uint256 beforeRecipient = collateral.balanceOf(recipient);
        if (amount > 0) collateral.safeTransfer(recipient, amount);
        if (!(beforeOwn - collateral.balanceOf(address(this)) == amount && collateral.balanceOf(recipient) - beforeRecipient == amount)) revert EXACT_COLLATERAL();
    }
    function release(address recipient) external nonReentrant returns (uint256 amount) {
        if (!(msg.sender == lending && borrower != address(0) && !released)) revert PARENT_OPEN_ONLY();
        amount = collateral.balanceOf(address(this)); released = true; _send(recipient, amount);
    }
    function releasePartial(uint256 amount) external nonReentrant {
        if (!(msg.sender == lending && borrower != address(0) && !released)) revert PARENT_OPEN_ONLY();
        if (!(amount > 0 && amount < collateral.balanceOf(address(this)))) revert PARTIAL_AMOUNT();
        _send(borrower, amount);
    }
    function claimHistoricalRewards(uint256[] calldata ids) external nonReentrant returns (uint256) {
        if (!(address(collateral) == address(h) && borrower != address(0))) revert H_ONLY();
        return h.claimEpochs(ids, borrower);
    }
}

/// @notice INTEGRATED CANDIDATE, not an approved production deployment. Old contracts are unchanged.
/// Risk timer proves bounded repeated valid observations, not an observation of every instant.
/// Oracle manipulation capacity, final timings, real swap and final H custody still need acceptance.
contract DirectPolicyP2PLending is ReentrancyGuard {
    address private immutable legacyLending;
    using SafeERC20 for IERC20;
    error InvalidTerms();
    error BemExposureLimit();
    uint256 public constant GRACE = 3 days;
    uint256 public constant MAX_TERM = 365 days;
    uint256 public constant MAX_OFFER_LIFE = 90 days;
    uint256 public constant PRICE_MAX_AGE = 5 minutes;
    uint256 public constant INITIAL_BPS = 6000;
    uint256 public constant WITHDRAW_BPS = 6500;
    uint256 public constant WARNING_BPS = 8500;
    uint256 public constant DELIVERY_BPS = 9500;
    ILoanH public immutable h;
    IERC20 public immutable bem;
    IERC20 public immutable usdt;
    IBemCollateralOracle public immutable admissionOracle;
    IPolicyRiskPrices public immutable riskOracle;
    IPolicyBemSwap public immutable swapAdapter;
    uint32 public immutable confirmationSeconds;
    uint32 public immutable maximumObservationGap;
    uint16 public immutable maximumSlippageBps;
    uint256 public immutable maximumBemPrincipal;
    // Global ACTIVE BEM-collateral original principal, not merely a per-order limit.
    // Idle requests/offers do not reserve scarce capacity; both matching paths check atomically.
    uint256 public activeBemPrincipal;
    address public immutable collateralImplementation;
    address public immutable fundingImplementation;
    uint256 public nextLoan = 1;
    uint256 public nextOffer = 1;

    enum DeliveryMode { DirectCollateral, SwapToUsdt }
    enum Status { Unknown, Requested, Active, Repaid, Delivered, Cancelled }
    enum OfferStatus { Unknown, Open, Matched, Cancelled }
    struct Configuration {
        address admissionOracle;
        address riskOracle;
        address swapAdapter;
        uint32 confirmationSeconds;
        uint32 maximumObservationGap;
        uint16 maximumSlippageBps;
        uint256 maximumBemPrincipal;
    }
    struct Terms {
        address collateralToken;
        address loanToken;
        uint256 collateralAmount;
        uint256 principal;
        uint256 repayment;
        uint64 duration;
        uint64 offerExpiry;
        uint256 expectedLossEpoch;
        bool allowRenewal;
        DeliveryMode deliveryMode;
        uint16 slippageBps;
    }
    struct Loan {
        address borrower;
        address lender;
        address vault;
        Terms terms;
        uint256 repayment;
        uint64 originalDueAt;
        uint64 dueAt;
        Status status;
        bool renewed;
        bytes32 termsHash;
    }
    struct Offer { address lender; address vault; Terms terms; OfferStatus status; uint256 loanId; bytes32 termsHash; }
    struct Risk { uint64 startedAt; uint64 lastObservedAt; uint32 observations; }
    mapping(uint256 => Loan) private loanRecords;
    mapping(uint256 => Offer) private offerRecords;
    mapping(uint256 => Risk) public priceRisk;
    mapping(address => mapping(address => uint256)) public proceeds;
    mapping(address => uint256) public liabilities;

    event Requested(uint256 indexed id, address indexed borrower, address vault, bytes32 termsHash);
    event Offered(uint256 indexed id, address indexed lender, address vault, bytes32 termsHash);
    event Funded(uint256 indexed id, address indexed lender, uint256 dueAt);
    event OfferClosed(uint256 indexed id, bool matched, uint256 loanId);
    event AddedCollateral(uint256 indexed id, uint256 amount);
    event PartialCollateralReturned(uint256 indexed id, uint256 amount, uint256 remainingValue);
    event RiskObserved(uint256 indexed id, bool warning, bool dangerous, uint256 minimumValue, uint256 maximumValue);
    event RiskCleared(uint256 indexed id, bool priceUnavailable);
    event Renewed(uint256 indexed id, uint256 dueAt, uint256 repayment);
    event Repaid(uint256 indexed id, uint256 repayment);
    event Delivered(uint256 indexed id, DeliveryMode mode, uint256 collateral, uint256 usdtReceived, uint256 lenderCredit, uint256 borrowerCredit, bool priceTriggered);
    event Withdrawn(address indexed user, address indexed token, address recipient, uint256 amount);

    constructor(address h_, address usdt_, Configuration memory config, address legacy_) {
        if (!(legacy_.code.length > 0 || block.chainid == 31337 && legacy_ == address(0))) revert TOKEN_BINDINGS();
        if (block.chainid == 56 && legacy_ != 0x48dd7012b8DFB8040650b315bFD18431f98B0F30) revert TOKEN_BINDINGS();
        legacyLending = legacy_;
        if (!(h_.code.length > 0 && usdt_.code.length > 0)) revert TOKEN_BINDINGS();
        h = ILoanH(h_); bem = IERC20(ILoanH(h_).bem()); usdt = IERC20(usdt_);
        if (!(address(bem) != h_ && address(bem) != usdt_ && h_ != usdt_)) revert DISTINCT_TOKENS();
        if (!(IERC20Metadata(h_).decimals() == 18 && IERC20Metadata(address(bem)).decimals() == 8 && IERC20Metadata(usdt_).decimals() == 18)) revert TOKEN_DECIMALS();
        if (!(config.confirmationSeconds > 0 && config.maximumObservationGap > 0 && config.maximumObservationGap <= config.confirmationSeconds)) revert RISK_TIMINGS();
        if (!(config.maximumSlippageBps > 0 && config.maximumSlippageBps < 10000 && config.maximumBemPrincipal > 0)) revert CAPACITY_AND_SLIPPAGE();
        admissionOracle = IBemCollateralOracle(config.admissionOracle); riskOracle = IPolicyRiskPrices(config.riskOracle); swapAdapter = IPolicyBemSwap(config.swapAdapter);
        for (uint256 i; i < 3; ++i) {
            address adapter = i == 0 ? config.admissionOracle : i == 1 ? config.riskOracle : config.swapAdapter;
            if (adapter == address(0)) continue;
            if (!(adapter.code.length > 0)) revert ADAPTER_CODE();
            if (!(IPolicyRiskPrices(adapter).bem() == address(bem) && IPolicyRiskPrices(adapter).usdt() == usdt_)) revert ADAPTER_BINDINGS();
        }
        confirmationSeconds = config.confirmationSeconds; maximumObservationGap = config.maximumObservationGap;
        maximumSlippageBps = config.maximumSlippageBps; maximumBemPrincipal = config.maximumBemPrincipal;
        collateralImplementation = address(new DirectPolicyCollateralVault(address(this), h_));
        fundingImplementation = address(new P2PFundingVault(address(this)));
    }

    function loan(uint256 id) external view returns (Loan memory) { return loanRecords[id]; }
    function offer(uint256 id) external view returns (Offer memory) { return offerRecords[id]; }
    function foreclosureAt(uint256 id) public view returns (uint256) { return uint256(loanRecords[id].dueAt) + GRACE; }
    function outstandingDebt(uint256 id) external view returns (uint256) { return loanRecords[id].status == Status.Active ? loanRecords[id].repayment : 0; }
    function collateralNow(uint256 id) public view returns (uint256) {
        Loan storage item = loanRecords[id]; if (!(item.status != Status.Unknown)) revert UNKNOWN_LOAN();
        return IERC20(item.terms.collateralToken).balanceOf(item.vault);
    }
    function validPair(address collateral, address token) public view returns (bool) {
        return (collateral == address(h) && (token == address(bem) || token == address(usdt))) || (collateral == address(bem) && token == address(usdt));
    }
    function _fresh(uint256 value, uint64 timestamp) private view {
        if (!(value > 0 && timestamp <= block.timestamp && block.timestamp - timestamp <= PRICE_MAX_AGE)) revert INVALID_PRICE();
    }
    function _admission(uint256 amount) private view returns (uint256 value) {
        if (!(address(admissionOracle) != address(0))) revert NO_ADMISSION_ORACLE();
        uint64 timestamp; (value, timestamp) = admissionOracle.quote{gas:200000}(amount); _fresh(value, timestamp);
    }
    function riskValues(uint256 amount) public view returns (uint256 minimumValue, uint256 maximumValue) {
        if (!(address(riskOracle) != address(0))) revert NO_RISK_ORACLE();
        uint64 timestamp; (minimumValue, maximumValue, timestamp) = riskOracle.riskQuote{gas:350000}(amount);
        _fresh(minimumValue, timestamp); if (!(maximumValue >= minimumValue)) revert RISK_PRICE_ORDER();
    }
    function _ratioAtLeast(uint256 principal, uint256 value, uint256 bps) private pure returns (bool) {
        return value <= Math.mulDiv(principal, 10000, bps);
    }
    function _initial(Terms memory terms) private view {
        if (terms.collateralToken == address(h)) {
            if (!(!h.paused() && h.lossEpoch() == terms.expectedLossEpoch)) revert H_REVIEW_REQUIRED();
        } else {
            if (!(address(riskOracle) != address(0) && terms.principal <= maximumBemPrincipal)) revert BEM_RISK_OR_CAPACITY();
            (uint256 minimumValue,) = riskValues(terms.collateralAmount);
            uint256 value = Math.min(_admission(terms.collateralAmount), minimumValue);
            if (!(terms.principal <= Math.mulDiv(value, INITIAL_BPS, 10000))) revert INITIAL_60_PERCENT();
        }
    }
    function _validate(Terms memory terms) private view {
        if (!validPair(terms.collateralToken, terms.loanToken)) revert InvalidTerms();
        if (terms.collateralAmount == 0 || terms.principal == 0 || terms.repayment < terms.principal) revert InvalidTerms();
        if (terms.duration == 0 || terms.duration > MAX_TERM || terms.offerExpiry <= block.timestamp || terms.offerExpiry > block.timestamp + MAX_OFFER_LIFE) revert InvalidTerms();
        if (block.timestamp + 2 * terms.duration > type(uint64).max) revert InvalidTerms();
        if (terms.allowRenewal) P2PSettlementMath.renewedRepayment(terms.principal, terms.repayment);
        if (terms.collateralToken == address(h)) { if (terms.deliveryMode != DeliveryMode.DirectCollateral || terms.slippageBps != 0) revert InvalidTerms(); }
        else if (terms.expectedLossEpoch != 0) revert InvalidTerms();
        if (terms.deliveryMode == DeliveryMode.SwapToUsdt) { if (address(swapAdapter) == address(0) || terms.slippageBps == 0 || terms.slippageBps > maximumSlippageBps) revert InvalidTerms(); }
        else if (terms.slippageBps != 0) revert InvalidTerms();
        _initial(terms);
    }
    function _lock(address borrower, address token, uint256 amount) private returns (address vault) {
        vault = Clones.clone(collateralImplementation); DirectPolicyCollateralVault(vault).initialize(borrower, token);
        uint256 beforeVault = IERC20(token).balanceOf(vault); uint256 beforeUser = IERC20(token).balanceOf(borrower);
        IERC20(token).safeTransferFrom(borrower, vault, amount);
        if (!(IERC20(token).balanceOf(vault) - beforeVault == amount && beforeUser - IERC20(token).balanceOf(borrower) == amount)) revert EXACT_COLLATERAL();
    }
    function _pull(IERC20 token, address from, uint256 amount) private {
        uint256 beforeOwn = token.balanceOf(address(this)); uint256 beforeUser = token.balanceOf(from);
        token.safeTransferFrom(from, address(this), amount);
        if (!(token.balanceOf(address(this)) - beforeOwn == amount && beforeUser - token.balanceOf(from) == amount)) revert EXACT_PAYMENT();
    }
    function _send(IERC20 token, address to, uint256 amount) private {
        if (!(to != address(0) && to != address(this))) revert BAD_RECIPIENT();
        uint256 beforeOwn = token.balanceOf(address(this)); uint256 beforeUser = token.balanceOf(to);
        token.safeTransfer(to, amount);
        if (!(beforeOwn - token.balanceOf(address(this)) == amount && token.balanceOf(to) - beforeUser == amount)) revert EXACT_PAYMENT();
    }
    event PaidDirect(address indexed user, address indexed token, uint256 amount);
    event PaymentDeferred(address indexed user, address indexed token, uint256 amount);
    event CollateralReturnDeferred(uint256 indexed id, address indexed borrower);
    function payDirect(address token, address recipient, uint256 amount) external {
        if (!(msg.sender == address(this))) revert SELF_ONLY();
        _send(IERC20(token), recipient, amount);
    }
    function _credit(address user, address token, uint256 amount) private {
        if (amount == 0) return;
        // A reverting external self-call atomically rolls back a partial/false
        // token transfer. Reserve prevents estimateGas selecting a cheap OOG catch.
        if (!(gasleft() >= 220000)) revert PAYMENT_GAS_RESERVE();
        try this.payDirect{gas:150000}(token, user, amount) { emit PaidDirect(user, token, amount); }
        catch { proceeds[user][token] += amount; liabilities[token] += amount; emit PaymentDeferred(user, token, amount); }
    }
    function _activate(uint256 id, address lender) private {
        Loan storage item = loanRecords[id]; if (block.timestamp + 2 * item.terms.duration > type(uint64).max) revert InvalidTerms();
        if (item.terms.collateralToken == address(bem)) {
            activeBemPrincipal += item.terms.principal;
            if (activeBemPrincipal + (legacyLending == address(0) ? 0 : ILegacyBemExposure(legacyLending).activeBemPrincipal()) > maximumBemPrincipal) revert BemExposureLimit();
        }
        item.lender = lender; item.originalDueAt = uint64(block.timestamp + item.terms.duration);
        item.dueAt = item.originalDueAt; item.status = Status.Active; emit Funded(id, lender, item.dueAt);
    }
    function request(Terms calldata terms) external nonReentrant returns (uint256 id) {
        _validate(terms); id = nextLoan++;
        address vault = _lock(msg.sender, terms.collateralToken, terms.collateralAmount);
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), id, msg.sender, vault, terms));
        loanRecords[id] = Loan(msg.sender, address(0), vault, terms, terms.repayment, 0, 0, Status.Requested, false, digest);
        emit Requested(id, msg.sender, vault, digest);
    }
    function fund(uint256 id, bytes32 expectedTermsHash, uint256 minimumCollateral) external nonReentrant {
        Loan storage item = loanRecords[id]; if (!(item.status == Status.Requested && msg.sender != item.borrower && block.timestamp < item.terms.offerExpiry)) revert NOT_FUNDABLE();
        if (!(item.termsHash == expectedTermsHash && minimumCollateral > 0)) revert REVIEWED_TERMS();
        Terms memory terms = item.terms; terms.collateralAmount = collateralNow(id);
        if (!(terms.collateralAmount >= minimumCollateral && terms.collateralAmount >= item.terms.collateralAmount)) revert COLLATERAL_MINIMUM();
        _initial(terms); _activate(id, msg.sender);
        IERC20 token = IERC20(terms.loanToken); _pull(token, msg.sender, terms.principal); _send(token, item.borrower, terms.principal);
        if (!(token.balanceOf(address(this)) >= liabilities[terms.loanToken])) revert CREDIT_DEFICIT();
    }
    function cancelRequest(uint256 id) external nonReentrant {
        Loan storage item = loanRecords[id]; if (!(item.status == Status.Requested && item.borrower == msg.sender)) revert BORROWER_REQUEST_ONLY();
        item.status = Status.Cancelled; DirectPolicyCollateralVault(item.vault).release(item.borrower);
    }
    function createLendOffer(Terms calldata terms) external nonReentrant returns (uint256 id) {
        _validate(terms); id = nextOffer++; address vault = Clones.clone(fundingImplementation);
        P2PFundingVault(vault).initialize(msg.sender, terms.loanToken, terms.principal);
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), id, msg.sender, vault, terms));
        offerRecords[id] = Offer(msg.sender, vault, terms, OfferStatus.Open, 0, digest);
        uint256 beforeVault = IERC20(terms.loanToken).balanceOf(vault); uint256 beforeUser = IERC20(terms.loanToken).balanceOf(msg.sender);
        IERC20(terms.loanToken).safeTransferFrom(msg.sender, vault, terms.principal);
        if (!(IERC20(terms.loanToken).balanceOf(vault) - beforeVault == terms.principal && beforeUser - IERC20(terms.loanToken).balanceOf(msg.sender) == terms.principal)) revert EXACT_FUNDING();
        emit Offered(id, msg.sender, vault, digest);
    }
    function cancelOffer(uint256 id) external nonReentrant {
        Offer storage item = offerRecords[id]; if (!(item.status == OfferStatus.Open && item.lender == msg.sender)) revert LENDER_OPEN_OFFER();
        item.status = OfferStatus.Cancelled; P2PFundingVault(item.vault).refund(item.lender); emit OfferClosed(id, false, 0);
    }
    function takeOffer(uint256 id, bytes32 expectedTermsHash, uint256 maximumCollateral) external nonReentrant returns (uint256 loanId) {
        Offer storage item = offerRecords[id]; if (!(item.status == OfferStatus.Open && msg.sender != item.lender && block.timestamp < item.terms.offerExpiry)) revert NOT_TAKEABLE();
        if (!(expectedTermsHash == item.termsHash && maximumCollateral >= item.terms.collateralAmount)) revert REVIEWED_TERMS();
        _validate(item.terms); loanId = nextLoan++; item.status = OfferStatus.Matched; item.loanId = loanId;
        address vault = _lock(msg.sender, item.terms.collateralToken, item.terms.collateralAmount);
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), loanId, msg.sender, vault, item.terms));
        loanRecords[loanId] = Loan(msg.sender, item.lender, vault, item.terms, item.terms.repayment, 0, 0, Status.Requested, false, digest);
        _activate(loanId, item.lender); P2PFundingVault(item.vault).payPrincipal(msg.sender); emit OfferClosed(id, true, loanId);
    }
    function withdrawFundingExcess(uint256 id) external nonReentrant {
        Offer storage item = offerRecords[id]; if (!(item.lender == msg.sender && (item.status == OfferStatus.Matched || item.status == OfferStatus.Cancelled))) revert LENDER_CLOSED_OFFER();
        P2PFundingVault(item.vault).sweepClosed(item.lender);
    }
    function addCollateral(uint256 id, uint256 amount) external nonReentrant {
        Loan storage item = loanRecords[id]; if (!(item.borrower == msg.sender && item.terms.collateralToken == address(bem) && (item.status == Status.Active || item.status == Status.Requested) && amount > 0)) revert BEM_BORROWER_ONLY();
        uint256 beforeVault = bem.balanceOf(item.vault); uint256 beforeUser = bem.balanceOf(msg.sender);
        bem.safeTransferFrom(msg.sender, item.vault, amount);
        if (!(bem.balanceOf(item.vault) - beforeVault == amount && beforeUser - bem.balanceOf(msg.sender) == amount)) revert EXACT_COLLATERAL();
        if (item.status == Status.Active) _observeRisk(id);
        emit AddedCollateral(id, amount);
    }
    function withdrawPartialCollateral(uint256 id, uint256 amount, uint256 minimumRemainingValue) external nonReentrant {
        Loan storage item = loanRecords[id]; if (!(item.borrower == msg.sender && item.status == Status.Active && item.terms.collateralToken == address(bem))) revert BEM_BORROWER_ONLY();
        uint256 balance = collateralNow(id); if (!(amount > 0 && amount < balance)) revert PARTIAL_AMOUNT();
        (uint256 riskMinimum,) = riskValues(balance - amount);
        uint256 value = Math.min(_admission(balance - amount), riskMinimum);
        if (!(value >= minimumRemainingValue && item.terms.principal <= Math.mulDiv(value, WITHDRAW_BPS, 10000))) revert WITHDRAW_65_PERCENT();
        DirectPolicyCollateralVault(item.vault).releasePartial(amount); _observeRisk(id); emit PartialCollateralReturned(id, amount, value);
    }
    function _observeRisk(uint256 id) private {
        // Prevent estimateGas from selecting a cheap caught-OOG path that falsely "observes"
        // an unavailable price and clears the timer. Leave room for the 350k quote and updates.
        if (!(gasleft() >= 500000)) revert RISK_GAS_RESERVE();
        Loan storage item = loanRecords[id];
        try this.riskValues(collateralNow(id)) returns (uint256 minimumValue, uint256 maximumValue) {
            bool danger = _ratioAtLeast(item.terms.principal, maximumValue, DELIVERY_BPS);
            emit RiskObserved(id, _ratioAtLeast(item.terms.principal, minimumValue, WARNING_BPS), danger, minimumValue, maximumValue);
            if (!danger) { delete priceRisk[id]; emit RiskCleared(id, false); return; }
            Risk storage record = priceRisk[id];
            if (record.startedAt == 0 || block.timestamp - record.lastObservedAt > maximumObservationGap) {
                record.startedAt = uint64(block.timestamp); record.observations = 1;
            } else if (block.timestamp > record.lastObservedAt && record.observations < type(uint32).max) record.observations++;
            record.lastObservedAt = uint64(block.timestamp);
        } catch {
            delete priceRisk[id]; emit RiskCleared(id, true);
        }
    }
    function observeRisk(uint256 id) external nonReentrant {
        Loan storage item = loanRecords[id]; if (!(item.status == Status.Active && item.terms.collateralToken == address(bem))) revert ACTIVE_BEM_ONLY();
        _observeRisk(id);
    }
    function renew(uint256 id, uint64 expectedDueAt, uint256 expectedRepayment) external nonReentrant {
        Loan storage item = loanRecords[id]; if (!(item.status == Status.Active && item.borrower == msg.sender && item.terms.allowRenewal && !item.renewed)) revert ONE_PREAUTHORIZED_RENEWAL();
        uint64 due = uint64(uint256(item.originalDueAt) + item.terms.duration);
        uint256 repayment = P2PSettlementMath.renewedRepayment(item.terms.principal, item.terms.repayment);
        if (!(due == expectedDueAt && repayment == expectedRepayment)) revert REVIEWED_RENEWAL();
        item.renewed = true; item.dueAt = due; item.repayment = repayment;
        // No price call, collateral reset or risk-timer reset. Extending a past date may remain overdue.
        emit Renewed(id, due, repayment);
    }
    function repay(uint256 id, uint256 expectedRepayment) external nonReentrant {
        Loan storage item = loanRecords[id]; if (!(item.status == Status.Active && item.borrower == msg.sender && block.timestamp < foreclosureAt(id))) revert NOT_REPAYABLE();
        if (!(item.repayment == expectedRepayment)) revert REVIEWED_REPAYMENT();
        item.status = Status.Repaid; delete priceRisk[id];
        if (item.terms.collateralToken == address(bem)) activeBemPrincipal -= item.terms.principal;
        _pull(IERC20(item.terms.loanToken), item.borrower, item.repayment); _credit(item.lender, item.terms.loanToken, item.repayment);
        emit Repaid(id, item.repayment);
        if (!(gasleft() >= 850000)) revert RETURN_GAS_RESERVE();
        try DirectPolicyCollateralVault(item.vault).release{gas:700000}(item.borrower) returns (uint256) {}
        catch { emit CollateralReturnDeferred(id, item.borrower); }
    }
    function withdrawCollateral(uint256 id) external nonReentrant {
        Loan storage item = loanRecords[id]; if (!(item.status == Status.Repaid && item.borrower == msg.sender)) revert REPAID_BORROWER();
        DirectPolicyCollateralVault(item.vault).release(item.borrower);
    }
    function _deliver(uint256 id, uint256 minimumUsdt, uint256 deadline, bool byPrice) private {
        Loan storage item = loanRecords[id];
        item.status = Status.Delivered; delete priceRisk[id];
        if (item.terms.collateralToken == address(bem)) activeBemPrincipal -= item.terms.principal;
        uint256 collateral; uint256 received; uint256 lenderCredit; uint256 borrowerCredit;
        if (item.terms.deliveryMode == DeliveryMode.DirectCollateral) collateral = DirectPolicyCollateralVault(item.vault).release(item.lender);
        else {
            if (!(minimumUsdt > 0 && deadline >= block.timestamp && deadline <= block.timestamp + 5 minutes)) revert SWAP_REVIEW_LIMITS();
            uint256 floor = Math.mulDiv(_admission(collateralNow(id)), 10000 - item.terms.slippageBps, 10000);
            if (!(minimumUsdt >= floor && floor > 0)) revert MINIMUM_SWAP_OUTPUT();
            uint256 beforeBem = bem.balanceOf(address(this)); uint256 beforeUsdt = usdt.balanceOf(address(this));
            collateral = DirectPolicyCollateralVault(item.vault).release(address(this));
            bem.forceApprove(address(swapAdapter), collateral);
            uint256 returned = swapAdapter.swapAll(collateral, minimumUsdt, deadline);
            bem.forceApprove(address(swapAdapter), 0);
            received = usdt.balanceOf(address(this)) - beforeUsdt;
            if (!(received == returned && received >= minimumUsdt && bem.balanceOf(address(this)) == beforeBem)) revert EXACT_SWAP_ACCOUNTING();
            (lenderCredit, borrowerCredit) = P2PSettlementMath.splitUsdt(received, item.repayment);
            _credit(item.lender, address(usdt), lenderCredit); _credit(item.borrower, address(usdt), borrowerCredit);
            if (!(usdt.balanceOf(address(this)) >= liabilities[address(usdt)])) revert CREDIT_DEFICIT();
        }
        emit Delivered(id, item.terms.deliveryMode, collateral, received, lenderCredit, borrowerCredit, byPrice);
    }
    function executePriceDelivery(uint256 id, uint256 minimumUsdt, uint256 deadline) external nonReentrant returns (bool delivered) {
        Loan storage item = loanRecords[id]; if (!(item.status == Status.Active && item.terms.collateralToken == address(bem))) revert ACTIVE_BEM_ONLY();
        Risk storage record = priceRisk[id];
        if (!(record.startedAt > 0 && record.observations >= 2 && block.timestamp >= uint256(record.startedAt) + confirmationSeconds && block.timestamp - record.lastObservedAt <= maximumObservationGap)) revert RISK_NOT_CONFIRMED();
        if (!(gasleft() >= 500000)) revert RISK_GAS_RESERVE();
        try this.riskValues(collateralNow(id)) returns (uint256, uint256 maximumValue) {
            if (!_ratioAtLeast(item.terms.principal, maximumValue, DELIVERY_BPS)) {
                delete priceRisk[id]; emit RiskCleared(id, false); return false;
            }
        } catch { delete priceRisk[id]; emit RiskCleared(id, true); return false; }
        _deliver(id, minimumUsdt, deadline, true);
        return true;
    }
    function foreclose(uint256 id, uint256 minimumUsdt, uint256 deadline) external nonReentrant {
        Loan storage item = loanRecords[id]; if (!(item.status == Status.Active && msg.sender == item.lender && block.timestamp >= foreclosureAt(id))) revert LENDER_AFTER_GRACE();
        _deliver(id, minimumUsdt, deadline, false);
    }
    function withdrawProceeds(address token, address recipient) external nonReentrant returns (uint256 amount) {
        if (!(token == address(bem) || token == address(usdt))) revert CREDIT_TOKEN();
        amount = proceeds[msg.sender][token]; if (!(amount > 0 && IERC20(token).balanceOf(address(this)) >= liabilities[token])) revert NO_FUNDED_CREDIT();
        proceeds[msg.sender][token] = 0; liabilities[token] -= amount; _send(IERC20(token), recipient, amount);
        emit Withdrawn(msg.sender, token, recipient, amount);
    }
    // Anyone may retry delivery, but can never redirect an existing beneficiary.
    function retryProceeds(address user, address token) external nonReentrant returns (bool paid) {
        if (!(token == address(bem) || token == address(usdt))) revert SETTLEMENT_TOKEN_ONLY();
        uint256 amount = proceeds[user][token];
        if (amount == 0) return false;
        if (!(IERC20(token).balanceOf(address(this)) >= liabilities[token])) revert NO_FUNDED_CREDIT();
        proceeds[user][token] = 0; liabilities[token] -= amount;
        _credit(user, token, amount); paid = proceeds[user][token] == 0;
        if (paid) emit Withdrawn(user, token, user, amount);
    }
    function retryCollateral(uint256 id) external nonReentrant {
        Loan storage item = loanRecords[id];
        if (!(item.status == Status.Repaid && item.borrower != address(0))) revert REPAID_BORROWER();
        DirectPolicyCollateralVault(item.vault).release(item.borrower);
    }
}

/// @notice Read-only aggregation kept OUTSIDE the money-moving contract for EIP-170 headroom.
/// No signing, settlement, mutable policy, price fallback or custody authority.
contract DirectPolicyP2PRiskLens {
    function riskStatus(DirectPolicyP2PLending target, uint256 id) external view returns (bool warning, bool danger, bool confirmationReady, uint256 minimumValue, uint256 maximumValue) {
        DirectPolicyP2PLending.Loan memory item = target.loan(id);
        if (!(item.status == DirectPolicyP2PLending.Status.Active && item.terms.collateralToken == address(target.bem()))) revert ACTIVE_BEM_ONLY();
        (minimumValue, maximumValue) = target.riskValues(target.collateralNow(id));
        warning = minimumValue <= Math.mulDiv(item.terms.principal, 10000, 8500);
        danger = maximumValue <= Math.mulDiv(item.terms.principal, 10000, 9500);
        (uint64 startedAt, uint64 lastObservedAt, uint32 observations) = target.priceRisk(id);
        confirmationReady = danger && startedAt > 0 && observations >= 2 && block.timestamp >= uint256(startedAt) + target.confirmationSeconds() && block.timestamp - lastObservedAt <= target.maximumObservationGap();
    }
}
