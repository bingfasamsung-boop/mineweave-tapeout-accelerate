// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "hashpool-next/HashrateP2PLending.sol";
import "hashpool-next/P2PSettlementMath.sol";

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
contract PolicyCollateralVault is ReentrancyGuard {
    using SafeERC20 for IERC20;
    address public immutable lending;
    ILoanH public immutable h;
    IERC20 public collateral;
    address public borrower;
    bool public released;
    constructor(address lending_, address h_) { lending = lending_; h = ILoanH(h_); }
    function initialize(address borrower_, address token_) external {
        require(msg.sender == lending && borrower == address(0) && borrower_ != address(0), "INITIALIZE_ONCE");
        borrower = borrower_; collateral = IERC20(token_);
    }
    function _send(address recipient, uint256 amount) private {
        require(recipient != address(0) && recipient != address(this), "BAD_RECIPIENT");
        uint256 beforeOwn = collateral.balanceOf(address(this)); uint256 beforeRecipient = collateral.balanceOf(recipient);
        if (amount > 0) collateral.safeTransfer(recipient, amount);
        require(beforeOwn - collateral.balanceOf(address(this)) == amount && collateral.balanceOf(recipient) - beforeRecipient == amount, "EXACT_COLLATERAL");
    }
    function release(address recipient) external nonReentrant returns (uint256 amount) {
        require(msg.sender == lending && borrower != address(0) && !released, "PARENT_OPEN_ONLY");
        amount = collateral.balanceOf(address(this)); released = true; _send(recipient, amount);
    }
    function releasePartial(uint256 amount) external nonReentrant {
        require(msg.sender == lending && borrower != address(0) && !released, "PARENT_OPEN_ONLY");
        require(amount > 0 && amount < collateral.balanceOf(address(this)), "PARTIAL_AMOUNT");
        _send(borrower, amount);
    }
    function claimHistoricalRewards(uint256[] calldata ids) external nonReentrant returns (uint256) {
        require(address(collateral) == address(h) && borrower != address(0), "H_ONLY");
        return h.claimEpochs(ids, borrower);
    }
}

/// @notice INTEGRATED CANDIDATE, not an approved production deployment. Old contracts are unchanged.
/// Risk timer proves bounded repeated valid observations, not an observation of every instant.
/// Oracle manipulation capacity, final timings, real swap and final H custody still need acceptance.
contract PolicyP2PLending is ReentrancyGuard {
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

    constructor(address h_, address usdt_, Configuration memory config) {
        require(h_.code.length > 0 && usdt_.code.length > 0, "TOKEN_BINDINGS");
        h = ILoanH(h_); bem = IERC20(ILoanH(h_).bem()); usdt = IERC20(usdt_);
        require(address(bem) != h_ && address(bem) != usdt_ && h_ != usdt_, "DISTINCT_TOKENS");
        require(IERC20Metadata(h_).decimals() == 18 && IERC20Metadata(address(bem)).decimals() == 8 && IERC20Metadata(usdt_).decimals() == 18, "TOKEN_DECIMALS");
        require(config.confirmationSeconds > 0 && config.maximumObservationGap > 0 && config.maximumObservationGap <= config.confirmationSeconds, "RISK_TIMINGS");
        require(config.maximumSlippageBps > 0 && config.maximumSlippageBps < 10000 && config.maximumBemPrincipal > 0, "CAPACITY_AND_SLIPPAGE");
        admissionOracle = IBemCollateralOracle(config.admissionOracle); riskOracle = IPolicyRiskPrices(config.riskOracle); swapAdapter = IPolicyBemSwap(config.swapAdapter);
        for (uint256 i; i < 3; ++i) {
            address adapter = i == 0 ? config.admissionOracle : i == 1 ? config.riskOracle : config.swapAdapter;
            if (adapter == address(0)) continue;
            require(adapter.code.length > 0, "ADAPTER_CODE");
            require(IPolicyRiskPrices(adapter).bem() == address(bem) && IPolicyRiskPrices(adapter).usdt() == usdt_, "ADAPTER_BINDINGS");
        }
        confirmationSeconds = config.confirmationSeconds; maximumObservationGap = config.maximumObservationGap;
        maximumSlippageBps = config.maximumSlippageBps; maximumBemPrincipal = config.maximumBemPrincipal;
        collateralImplementation = address(new PolicyCollateralVault(address(this), h_));
        fundingImplementation = address(new P2PFundingVault(address(this)));
    }

    function loan(uint256 id) external view returns (Loan memory) { return loanRecords[id]; }
    function offer(uint256 id) external view returns (Offer memory) { return offerRecords[id]; }
    function foreclosureAt(uint256 id) public view returns (uint256) { return uint256(loanRecords[id].dueAt) + GRACE; }
    function outstandingDebt(uint256 id) external view returns (uint256) { return loanRecords[id].status == Status.Active ? loanRecords[id].repayment : 0; }
    function collateralNow(uint256 id) public view returns (uint256) {
        Loan storage item = loanRecords[id]; require(item.status != Status.Unknown, "UNKNOWN_LOAN");
        return IERC20(item.terms.collateralToken).balanceOf(item.vault);
    }
    function validPair(address collateral, address token) public view returns (bool) {
        return (collateral == address(h) && (token == address(bem) || token == address(usdt))) || (collateral == address(bem) && token == address(usdt));
    }
    function _fresh(uint256 value, uint64 timestamp) private view {
        require(value > 0 && timestamp <= block.timestamp && block.timestamp - timestamp <= PRICE_MAX_AGE, "INVALID_PRICE");
    }
    function _admission(uint256 amount) private view returns (uint256 value) {
        require(address(admissionOracle) != address(0), "NO_ADMISSION_ORACLE");
        uint64 timestamp; (value, timestamp) = admissionOracle.quote{gas:200000}(amount); _fresh(value, timestamp);
    }
    function riskValues(uint256 amount) public view returns (uint256 minimumValue, uint256 maximumValue) {
        require(address(riskOracle) != address(0), "NO_RISK_ORACLE");
        uint64 timestamp; (minimumValue, maximumValue, timestamp) = riskOracle.riskQuote{gas:350000}(amount);
        _fresh(minimumValue, timestamp); require(maximumValue >= minimumValue, "RISK_PRICE_ORDER");
    }
    function _ratioAtLeast(uint256 principal, uint256 value, uint256 bps) private pure returns (bool) {
        return value <= Math.mulDiv(principal, 10000, bps);
    }
    function _initial(Terms memory terms) private view {
        if (terms.collateralToken == address(h)) {
            require(!h.paused() && h.lossEpoch() == terms.expectedLossEpoch, "H_REVIEW_REQUIRED");
        } else {
            require(address(riskOracle) != address(0) && terms.principal <= maximumBemPrincipal, "BEM_RISK_OR_CAPACITY");
            (uint256 minimumValue,) = riskValues(terms.collateralAmount);
            uint256 value = Math.min(_admission(terms.collateralAmount), minimumValue);
            require(terms.principal <= Math.mulDiv(value, INITIAL_BPS, 10000), "INITIAL_60_PERCENT");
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
        vault = Clones.clone(collateralImplementation); PolicyCollateralVault(vault).initialize(borrower, token);
        uint256 beforeVault = IERC20(token).balanceOf(vault); uint256 beforeUser = IERC20(token).balanceOf(borrower);
        IERC20(token).safeTransferFrom(borrower, vault, amount);
        require(IERC20(token).balanceOf(vault) - beforeVault == amount && beforeUser - IERC20(token).balanceOf(borrower) == amount, "EXACT_COLLATERAL");
    }
    function _pull(IERC20 token, address from, uint256 amount) private {
        uint256 beforeOwn = token.balanceOf(address(this)); uint256 beforeUser = token.balanceOf(from);
        token.safeTransferFrom(from, address(this), amount);
        require(token.balanceOf(address(this)) - beforeOwn == amount && beforeUser - token.balanceOf(from) == amount, "EXACT_PAYMENT");
    }
    function _send(IERC20 token, address to, uint256 amount) private {
        require(to != address(0) && to != address(this), "BAD_RECIPIENT");
        uint256 beforeOwn = token.balanceOf(address(this)); uint256 beforeUser = token.balanceOf(to);
        token.safeTransfer(to, amount);
        require(beforeOwn - token.balanceOf(address(this)) == amount && token.balanceOf(to) - beforeUser == amount, "EXACT_PAYMENT");
    }
    function _credit(address user, address token, uint256 amount) private {
        proceeds[user][token] += amount; liabilities[token] += amount;
    }
    function _activate(uint256 id, address lender) private {
        Loan storage item = loanRecords[id]; if (block.timestamp + 2 * item.terms.duration > type(uint64).max) revert InvalidTerms();
        if (item.terms.collateralToken == address(bem)) {
            activeBemPrincipal += item.terms.principal;
            if (activeBemPrincipal > maximumBemPrincipal) revert BemExposureLimit();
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
        Loan storage item = loanRecords[id]; require(item.status == Status.Requested && msg.sender != item.borrower && block.timestamp < item.terms.offerExpiry, "NOT_FUNDABLE");
        require(item.termsHash == expectedTermsHash && minimumCollateral > 0, "REVIEWED_TERMS");
        Terms memory terms = item.terms; terms.collateralAmount = collateralNow(id);
        require(terms.collateralAmount >= minimumCollateral && terms.collateralAmount >= item.terms.collateralAmount, "COLLATERAL_MINIMUM");
        _initial(terms); _activate(id, msg.sender);
        IERC20 token = IERC20(terms.loanToken); _pull(token, msg.sender, terms.principal); _send(token, item.borrower, terms.principal);
        require(token.balanceOf(address(this)) >= liabilities[terms.loanToken], "CREDIT_DEFICIT");
    }
    function cancelRequest(uint256 id) external nonReentrant {
        Loan storage item = loanRecords[id]; require(item.status == Status.Requested && item.borrower == msg.sender, "BORROWER_REQUEST_ONLY");
        item.status = Status.Cancelled; PolicyCollateralVault(item.vault).release(item.borrower);
    }
    function createLendOffer(Terms calldata terms) external nonReentrant returns (uint256 id) {
        _validate(terms); id = nextOffer++; address vault = Clones.clone(fundingImplementation);
        P2PFundingVault(vault).initialize(msg.sender, terms.loanToken, terms.principal);
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), id, msg.sender, vault, terms));
        offerRecords[id] = Offer(msg.sender, vault, terms, OfferStatus.Open, 0, digest);
        uint256 beforeVault = IERC20(terms.loanToken).balanceOf(vault); uint256 beforeUser = IERC20(terms.loanToken).balanceOf(msg.sender);
        IERC20(terms.loanToken).safeTransferFrom(msg.sender, vault, terms.principal);
        require(IERC20(terms.loanToken).balanceOf(vault) - beforeVault == terms.principal && beforeUser - IERC20(terms.loanToken).balanceOf(msg.sender) == terms.principal, "EXACT_FUNDING");
        emit Offered(id, msg.sender, vault, digest);
    }
    function cancelOffer(uint256 id) external nonReentrant {
        Offer storage item = offerRecords[id]; require(item.status == OfferStatus.Open && item.lender == msg.sender, "LENDER_OPEN_OFFER");
        item.status = OfferStatus.Cancelled; P2PFundingVault(item.vault).refund(item.lender); emit OfferClosed(id, false, 0);
    }
    function takeOffer(uint256 id, bytes32 expectedTermsHash, uint256 maximumCollateral) external nonReentrant returns (uint256 loanId) {
        Offer storage item = offerRecords[id]; require(item.status == OfferStatus.Open && msg.sender != item.lender && block.timestamp < item.terms.offerExpiry, "NOT_TAKEABLE");
        require(expectedTermsHash == item.termsHash && maximumCollateral >= item.terms.collateralAmount, "REVIEWED_TERMS");
        _validate(item.terms); loanId = nextLoan++; item.status = OfferStatus.Matched; item.loanId = loanId;
        address vault = _lock(msg.sender, item.terms.collateralToken, item.terms.collateralAmount);
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), loanId, msg.sender, vault, item.terms));
        loanRecords[loanId] = Loan(msg.sender, item.lender, vault, item.terms, item.terms.repayment, 0, 0, Status.Requested, false, digest);
        _activate(loanId, item.lender); P2PFundingVault(item.vault).payPrincipal(msg.sender); emit OfferClosed(id, true, loanId);
    }
    function withdrawFundingExcess(uint256 id) external nonReentrant {
        Offer storage item = offerRecords[id]; require(item.lender == msg.sender && (item.status == OfferStatus.Matched || item.status == OfferStatus.Cancelled), "LENDER_CLOSED_OFFER");
        P2PFundingVault(item.vault).sweepClosed(item.lender);
    }
    function addCollateral(uint256 id, uint256 amount) external nonReentrant {
        Loan storage item = loanRecords[id]; require(item.borrower == msg.sender && item.terms.collateralToken == address(bem) && (item.status == Status.Active || item.status == Status.Requested) && amount > 0, "BEM_BORROWER_ONLY");
        uint256 beforeVault = bem.balanceOf(item.vault); uint256 beforeUser = bem.balanceOf(msg.sender);
        bem.safeTransferFrom(msg.sender, item.vault, amount);
        require(bem.balanceOf(item.vault) - beforeVault == amount && beforeUser - bem.balanceOf(msg.sender) == amount, "EXACT_COLLATERAL");
        if (item.status == Status.Active) _observeRisk(id);
        emit AddedCollateral(id, amount);
    }
    function withdrawPartialCollateral(uint256 id, uint256 amount, uint256 minimumRemainingValue) external nonReentrant {
        Loan storage item = loanRecords[id]; require(item.borrower == msg.sender && item.status == Status.Active && item.terms.collateralToken == address(bem), "BEM_BORROWER_ONLY");
        uint256 balance = collateralNow(id); require(amount > 0 && amount < balance, "PARTIAL_AMOUNT");
        (uint256 riskMinimum,) = riskValues(balance - amount);
        uint256 value = Math.min(_admission(balance - amount), riskMinimum);
        require(value >= minimumRemainingValue && item.terms.principal <= Math.mulDiv(value, WITHDRAW_BPS, 10000), "WITHDRAW_65_PERCENT");
        PolicyCollateralVault(item.vault).releasePartial(amount); _observeRisk(id); emit PartialCollateralReturned(id, amount, value);
    }
    function _observeRisk(uint256 id) private {
        // Prevent estimateGas from selecting a cheap caught-OOG path that falsely "observes"
        // an unavailable price and clears the timer. Leave room for the 350k quote and updates.
        require(gasleft() >= 500000, "RISK_GAS_RESERVE");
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
        Loan storage item = loanRecords[id]; require(item.status == Status.Active && item.terms.collateralToken == address(bem), "ACTIVE_BEM_ONLY");
        _observeRisk(id);
    }
    function renew(uint256 id, uint64 expectedDueAt, uint256 expectedRepayment) external nonReentrant {
        Loan storage item = loanRecords[id]; require(item.status == Status.Active && item.borrower == msg.sender && item.terms.allowRenewal && !item.renewed, "ONE_PREAUTHORIZED_RENEWAL");
        uint64 due = uint64(uint256(item.originalDueAt) + item.terms.duration);
        uint256 repayment = P2PSettlementMath.renewedRepayment(item.terms.principal, item.terms.repayment);
        require(due == expectedDueAt && repayment == expectedRepayment, "REVIEWED_RENEWAL");
        item.renewed = true; item.dueAt = due; item.repayment = repayment;
        // No price call, collateral reset or risk-timer reset. Extending a past date may remain overdue.
        emit Renewed(id, due, repayment);
    }
    function repay(uint256 id, uint256 expectedRepayment) external nonReentrant {
        Loan storage item = loanRecords[id]; require(item.status == Status.Active && item.borrower == msg.sender && block.timestamp < foreclosureAt(id), "NOT_REPAYABLE");
        require(item.repayment == expectedRepayment, "REVIEWED_REPAYMENT");
        item.status = Status.Repaid; delete priceRisk[id];
        if (item.terms.collateralToken == address(bem)) activeBemPrincipal -= item.terms.principal;
        _pull(IERC20(item.terms.loanToken), item.borrower, item.repayment); _credit(item.lender, item.terms.loanToken, item.repayment);
        emit Repaid(id, item.repayment);
    }
    function withdrawCollateral(uint256 id) external nonReentrant {
        Loan storage item = loanRecords[id]; require(item.status == Status.Repaid && item.borrower == msg.sender, "REPAID_BORROWER");
        PolicyCollateralVault(item.vault).release(item.borrower);
    }
    function _deliver(uint256 id, uint256 minimumUsdt, uint256 deadline, bool byPrice) private {
        Loan storage item = loanRecords[id];
        item.status = Status.Delivered; delete priceRisk[id];
        if (item.terms.collateralToken == address(bem)) activeBemPrincipal -= item.terms.principal;
        uint256 collateral; uint256 received; uint256 lenderCredit; uint256 borrowerCredit;
        if (item.terms.deliveryMode == DeliveryMode.DirectCollateral) collateral = PolicyCollateralVault(item.vault).release(item.lender);
        else {
            require(minimumUsdt > 0 && deadline >= block.timestamp && deadline <= block.timestamp + 5 minutes, "SWAP_REVIEW_LIMITS");
            uint256 floor = Math.mulDiv(_admission(collateralNow(id)), 10000 - item.terms.slippageBps, 10000);
            require(minimumUsdt >= floor && floor > 0, "MINIMUM_SWAP_OUTPUT");
            uint256 beforeBem = bem.balanceOf(address(this)); uint256 beforeUsdt = usdt.balanceOf(address(this));
            collateral = PolicyCollateralVault(item.vault).release(address(this));
            bem.forceApprove(address(swapAdapter), collateral);
            uint256 returned = swapAdapter.swapAll(collateral, minimumUsdt, deadline);
            bem.forceApprove(address(swapAdapter), 0);
            received = usdt.balanceOf(address(this)) - beforeUsdt;
            require(received == returned && received >= minimumUsdt && bem.balanceOf(address(this)) == beforeBem, "EXACT_SWAP_ACCOUNTING");
            (lenderCredit, borrowerCredit) = P2PSettlementMath.splitUsdt(received, item.repayment);
            _credit(item.lender, address(usdt), lenderCredit); _credit(item.borrower, address(usdt), borrowerCredit);
            require(usdt.balanceOf(address(this)) >= liabilities[address(usdt)], "CREDIT_DEFICIT");
        }
        emit Delivered(id, item.terms.deliveryMode, collateral, received, lenderCredit, borrowerCredit, byPrice);
    }
    function executePriceDelivery(uint256 id, uint256 minimumUsdt, uint256 deadline) external nonReentrant returns (bool delivered) {
        Loan storage item = loanRecords[id]; require(item.status == Status.Active && item.terms.collateralToken == address(bem), "ACTIVE_BEM_ONLY");
        Risk storage record = priceRisk[id];
        require(record.startedAt > 0 && record.observations >= 2 && block.timestamp >= uint256(record.startedAt) + confirmationSeconds && block.timestamp - record.lastObservedAt <= maximumObservationGap, "RISK_NOT_CONFIRMED");
        require(gasleft() >= 500000, "RISK_GAS_RESERVE");
        try this.riskValues(collateralNow(id)) returns (uint256, uint256 maximumValue) {
            if (!_ratioAtLeast(item.terms.principal, maximumValue, DELIVERY_BPS)) {
                delete priceRisk[id]; emit RiskCleared(id, false); return false;
            }
        } catch { delete priceRisk[id]; emit RiskCleared(id, true); return false; }
        _deliver(id, minimumUsdt, deadline, true);
        return true;
    }
    function foreclose(uint256 id, uint256 minimumUsdt, uint256 deadline) external nonReentrant {
        Loan storage item = loanRecords[id]; require(item.status == Status.Active && msg.sender == item.lender && block.timestamp >= foreclosureAt(id), "LENDER_AFTER_GRACE");
        _deliver(id, minimumUsdt, deadline, false);
    }
    function withdrawProceeds(address token, address recipient) external nonReentrant returns (uint256 amount) {
        require(token == address(bem) || token == address(usdt), "CREDIT_TOKEN");
        amount = proceeds[msg.sender][token]; require(amount > 0 && IERC20(token).balanceOf(address(this)) >= liabilities[token], "NO_FUNDED_CREDIT");
        proceeds[msg.sender][token] = 0; liabilities[token] -= amount; _send(IERC20(token), recipient, amount);
        emit Withdrawn(msg.sender, token, recipient, amount);
    }
}

/// @notice Read-only aggregation kept OUTSIDE the money-moving contract for EIP-170 headroom.
/// No signing, settlement, mutable policy, price fallback or custody authority.
contract PolicyP2PRiskLens {
    function riskStatus(PolicyP2PLending target, uint256 id) external view returns (bool warning, bool danger, bool confirmationReady, uint256 minimumValue, uint256 maximumValue) {
        PolicyP2PLending.Loan memory item = target.loan(id);
        require(item.status == PolicyP2PLending.Status.Active && item.terms.collateralToken == address(target.bem()), "ACTIVE_BEM_ONLY");
        (minimumValue, maximumValue) = target.riskValues(target.collateralNow(id));
        warning = minimumValue <= Math.mulDiv(item.terms.principal, 10000, 8500);
        danger = maximumValue <= Math.mulDiv(item.terms.principal, 10000, 9500);
        (uint64 startedAt, uint64 lastObservedAt, uint32 observations) = target.priceRisk(id);
        confirmationReady = danger && startedAt > 0 && observations >= 2 && block.timestamp >= uint256(startedAt) + target.confirmationSeconds() && block.timestamp - lastObservedAt <= target.maximumObservationGap();
    }
}
