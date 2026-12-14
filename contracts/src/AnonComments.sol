// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import {OwnableUpgradeable} from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import {EIP712Upgradeable} from "@openzeppelin/contracts-upgradeable/utils/cryptography/EIP712Upgradeable.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @notice Groth16 verifier for the post circuit (`circuits/post/post.circom`).
///         Matches the signature snarkjs exports for 6 public signals.
interface IPostVerifier {
    function verifyProof(
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC,
        uint256[6] calldata pubSignals
    ) external view returns (bool);
}

/// @notice The subset of `MembershipRegistry` that AnonComments reads.
interface IMembershipRoots {
    function knownRoot(uint256 root) external view returns (bool);
    function membershipRoot() external view returns (uint256);
}

/// @title AnonComments
/// @notice Anonymous comments for pooter.world (docs/PRIVACY_SPEC.md §2d, §3c).
///         Phase 1 (`postSigned`): a relayer submits a post signed by a per-thread
///         throwaway "handle" key, so no wallet appears onchain. The handle is a
///         claim, not proof of membership (mode 1, "unverified handle").
///         Phase 2 (`postProven`): anyone submits a Groth16 proof that a registered
///         member wrote the post (mode 2, "verified member"). Disabled until the
///         owner sets `postVerifier`.
/// @dev    UUPS. All state lives in one ERC-7201 namespace (see `AnonCommentsStorage`),
///         so upgrades can append fields without colliding with inherited OZ slots.
///         Every upgrade PR must diff `forge inspect AnonComments storageLayout`.
contract AnonComments is Initializable, UUPSUpgradeable, OwnableUpgradeable, EIP712Upgradeable {
    // ─────────────────────────────────────────────────────────────────────────
    // Types
    // ─────────────────────────────────────────────────────────────────────────

    struct AnonComment {
        bytes32 entityHash;
        bytes32 pseudonym; // mode 1: bytes32(uint256(uint160(handle))); mode 2: Poseidon pseudonym (pub[1])
        uint256 parentId; // 0 = top level; otherwise an AnonComments id in the same entity
        string content;
        uint64 timestamp;
        uint8 mode; // 1 = signed handle (unverified), 2 = proven member. Set by the function, never the caller.
        uint8 postIndex; // mode 2: pub[5], bound by the proof. mode 1: 0.
        bool exists;
    }

    /// @custom:storage-location erc7201:pooter.storage.AnonComments
    struct AnonCommentsStorage {
        address relayer;
        IPostVerifier postVerifier;
        IMembershipRoots membership;
        uint256 rootMaxAge;
        uint256 commentCount;
        mapping(uint256 => AnonComment) comments;
        mapping(bytes32 => uint256[]) entityComments;
        mapping(address => mapping(uint256 => bool)) usedNonce;
        mapping(bytes32 => mapping(uint256 => bool)) postNullifierSpent;
        mapping(uint256 => uint64) rootSeenAt;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Constants
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev keccak256(abi.encode(uint256(keccak256("pooter.storage.AnonComments")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant ANON_COMMENTS_STORAGE_LOCATION =
        0x3ad43f6c3e0de693c330cedf553ca498cfc278b6b08556d8e1bd50c21868ae00;

    /// @notice EIP-712 struct type signed by the handle key in `postSigned`.
    ///         Domain: name "AnonComments", version "1", chainId, verifyingContract = this proxy.
    bytes32 public constant ANON_POST_TYPEHASH =
        keccak256("AnonPost(bytes32 entityHash,bytes32 contentHash,uint256 parentId,uint256 nonce,uint256 deadline)");

    /// @notice BN254 scalar field order.
    uint256 public constant SNARK_SCALAR_FIELD =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    /// @notice Posts per member per entity. Must equal 2^LOG_MAX_POSTS of the deployed post circuit.
    uint256 public constant MAX_POSTS = 32;

    uint256 public constant MAX_CONTENT_LENGTH = 2000;

    uint8 public constant MODE_SIGNED = 1;
    uint8 public constant MODE_PROVEN = 2;

    // ─────────────────────────────────────────────────────────────────────────
    // Events
    // ─────────────────────────────────────────────────────────────────────────

    event AnonCommentCreated(
        uint256 indexed id, bytes32 indexed entityHash, bytes32 indexed pseudonym, uint256 parentId, uint8 mode
    );
    event RelayerChanged(address indexed previous, address indexed current);
    event PostVerifierChanged(address indexed previous, address indexed current);
    event MembershipChanged(address indexed previous, address indexed current);
    event RootMaxAgeChanged(uint256 previous, uint256 current);
    event RootSeen(uint256 indexed root, uint64 seenAt);

    // ─────────────────────────────────────────────────────────────────────────
    // Errors
    // ─────────────────────────────────────────────────────────────────────────

    error NotRelayer();
    error DeadlineExpired();
    error NonceUsed();
    error InvalidSignature();
    error EmptyContent();
    error TooLong();
    error ParentNotFound();
    error ParentEntityMismatch();
    error CommentNotFound();
    error ProvenPostingDisabled();
    error MembershipNotSet();
    error UnknownRoot();
    error RootExpired();
    error EntityExtMismatch();
    error ContentMismatch();
    error PostIndexOutOfRange();
    error NullifierUsed();
    error InvalidProof();

    // ─────────────────────────────────────────────────────────────────────────
    // Setup
    // ─────────────────────────────────────────────────────────────────────────

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    /// @param initialOwner  Contract owner (the treasury Safe, not a hot key).
    /// @param initialRelayer The only address allowed to call `postSigned`.
    /// @param initialRootMaxAge Max age in seconds of a non-current membership root (§3c).
    function initialize(address initialOwner, address initialRelayer, uint256 initialRootMaxAge) external initializer {
        __Ownable_init(initialOwner);
        __EIP712_init("AnonComments", "1");
        AnonCommentsStorage storage $ = _getStorage();
        $.relayer = initialRelayer;
        $.rootMaxAge = initialRootMaxAge;
        emit RelayerChanged(address(0), initialRelayer);
        emit RootMaxAgeChanged(0, initialRootMaxAge);
    }

    function _authorizeUpgrade(address) internal override onlyOwner {}

    modifier onlyRelayer() {
        if (msg.sender != _getStorage().relayer) revert NotRelayer();
        _;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Phase 1: signed handle
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Store a post signed by a per-thread handle key. Relayer only; the
    ///         contract re-checks the handle's signature, so the relayer can't
    ///         forge, alter or replay a post.
    /// @param nonce Unordered: any unused value per handle (the client uses 32 random bytes).
    /// @param sig   EIP-712 signature by `handle` over
    ///              AnonPost(entityHash, keccak256(bytes(content)), parentId, nonce, deadline).
    function postSigned(
        bytes32 entityHash,
        string calldata content,
        uint256 parentId,
        address handle,
        uint256 nonce,
        uint256 deadline,
        bytes calldata sig
    ) external onlyRelayer returns (uint256 id) {
        if (block.timestamp > deadline) revert DeadlineExpired();

        AnonCommentsStorage storage $ = _getStorage();
        if ($.usedNonce[handle][nonce]) revert NonceUsed();
        $.usedNonce[handle][nonce] = true;

        bytes32 digest = _hashTypedDataV4(
            keccak256(abi.encode(ANON_POST_TYPEHASH, entityHash, keccak256(bytes(content)), parentId, nonce, deadline))
        );
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, sig);
        if (err != ECDSA.RecoverError.NoError || signer != handle) revert InvalidSignature();

        id = _store(entityHash, content, parentId, bytes32(uint256(uint160(handle))), MODE_SIGNED, 0);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Phase 2: proven member
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Store a post with a Groth16 proof of membership. Anyone may call;
    ///         the proof is the authorisation. The UI always relays it, because a
    ///         self-submitted tx puts the member's wallet in tx.from.
    /// @param pub [root, pseudonym, postNullifier, entityExt, contentHash, postIndex]
    ///            - entityExt   = uint256(keccak256(abi.encode(entityHash))) % SNARK_SCALAR_FIELD.
    ///              For a bytes32, abi.encode and abi.encodePacked give the same 32 bytes,
    ///              so this is also keccak256(entityHash) read as raw bytes.
    ///            - contentHash = uint256(keccak256(abi.encode(entityHash, parentId, content))) % SNARK_SCALAR_FIELD
    ///              (`content` ABI-encoded as a dynamic `string`).
    /// @dev Checks follow PRIVACY_SPEC §3c in order. Check 3 (content binding) is
    ///      SECURITY-CRITICAL together with the circuit's contentHash squaring: do not remove.
    function postProven(
        bytes32 entityHash,
        string calldata content,
        uint256 parentId,
        uint256[2] calldata pA,
        uint256[2][2] calldata pB,
        uint256[2] calldata pC,
        uint256[6] calldata pub
    ) external returns (uint256 id) {
        AnonCommentsStorage storage $ = _getStorage();
        IPostVerifier verifier = $.postVerifier;
        if (address(verifier) == address(0)) revert ProvenPostingDisabled();

        // 1. Root is known to the registry and fresh enough.
        _checkRoot($, pub[0]);

        // 2. Proof is for this entity.
        if (pub[3] != uint256(keccak256(abi.encode(entityHash))) % SNARK_SCALAR_FIELD) revert EntityExtMismatch();

        // 3. SECURITY-CRITICAL: proof is for this exact content, parent and entity.
        if (pub[4] != uint256(keccak256(abi.encode(entityHash, parentId, content))) % SNARK_SCALAR_FIELD) {
            revert ContentMismatch();
        }

        // 4. Content length and parent (re-checked inside _store; cheap, and it fails before the pairing).
        _validate($, entityHash, content, parentId);

        // 5. Post index in range (the circuit enforces it too; catches a mismatched verifier).
        if (pub[5] >= MAX_POSTS) revert PostIndexOutOfRange();

        // 6. Nullifier unused for this entity.
        if ($.postNullifierSpent[entityHash][pub[2]]) revert NullifierUsed();

        // 7. Proof verifies (`view`, so a staticcall: no reentrancy).
        if (!verifier.verifyProof(pA, pB, pC, pub)) revert InvalidProof();

        // 8. Spend the nullifier and store.
        $.postNullifierSpent[entityHash][pub[2]] = true;
        id = _store(entityHash, content, parentId, bytes32(pub[1]), MODE_PROVEN, uint8(pub[5]));
    }

    /// @notice Stamp the registry's current root with the current time, so it stays
    ///         usable for `rootMaxAge` after it is replaced. Permissionless; the
    ///         operator should call it right after `MembershipRegistry.setRoot`.
    ///         `postProven` also stamps the current root on first use.
    function syncRoot() external {
        AnonCommentsStorage storage $ = _getStorage();
        if (address($.membership) == address(0)) revert MembershipNotSet();
        _stampCurrentRoot($, $.membership.membershipRoot());
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Owner
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Rotate the relayer. Not behind the upgrade delay, so a leaked key can
    ///         be replaced the same day. address(0) pauses Phase 1 posting.
    function setRelayer(address newRelayer) external onlyOwner {
        AnonCommentsStorage storage $ = _getStorage();
        emit RelayerChanged($.relayer, newRelayer);
        $.relayer = newRelayer;
    }

    /// @notice Set the Phase 2 verifier. address(0) disables `postProven`.
    function setPostVerifier(address newVerifier) external onlyOwner {
        AnonCommentsStorage storage $ = _getStorage();
        emit PostVerifierChanged(address($.postVerifier), newVerifier);
        $.postVerifier = IPostVerifier(newVerifier);
    }

    /// @notice Set the membership registry whose roots `postProven` accepts.
    function setMembership(address newMembership) external onlyOwner {
        AnonCommentsStorage storage $ = _getStorage();
        emit MembershipChanged(address($.membership), newMembership);
        $.membership = IMembershipRoots(newMembership);
    }

    /// @notice Max age in seconds of a non-current root (spec default 30 days).
    function setRootMaxAge(uint256 newRootMaxAge) external onlyOwner {
        AnonCommentsStorage storage $ = _getStorage();
        emit RootMaxAgeChanged($.rootMaxAge, newRootMaxAge);
        $.rootMaxAge = newRootMaxAge;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Reads (same names and shapes as MoralityComments)
    // ─────────────────────────────────────────────────────────────────────────

    function getComment(uint256 id) external view returns (AnonComment memory) {
        AnonComment storage c = _getStorage().comments[id];
        if (!c.exists) revert CommentNotFound();
        return c;
    }

    function getEntityComments(bytes32 entityHash, uint256 offset, uint256 limit)
        external
        view
        returns (uint256[] memory)
    {
        uint256[] storage ids = _getStorage().entityComments[entityHash];
        if (offset >= ids.length) return new uint256[](0);
        uint256 end = offset + limit;
        if (end > ids.length || end < offset) end = ids.length;
        uint256[] memory result = new uint256[](end - offset);
        for (uint256 i = offset; i < end; i++) {
            result[i - offset] = ids[i];
        }
        return result;
    }

    function getEntityCommentCount(bytes32 entityHash) external view returns (uint256) {
        return _getStorage().entityComments[entityHash].length;
    }

    function commentCount() external view returns (uint256) {
        return _getStorage().commentCount;
    }

    function relayer() external view returns (address) {
        return _getStorage().relayer;
    }

    function postVerifier() external view returns (address) {
        return address(_getStorage().postVerifier);
    }

    function membership() external view returns (address) {
        return address(_getStorage().membership);
    }

    function rootMaxAge() external view returns (uint256) {
        return _getStorage().rootMaxAge;
    }

    function usedNonce(address handle, uint256 nonce) external view returns (bool) {
        return _getStorage().usedNonce[handle][nonce];
    }

    function postNullifierSpent(bytes32 entityHash, uint256 nullifier) external view returns (bool) {
        return _getStorage().postNullifierSpent[entityHash][nullifier];
    }

    /// @notice When AnonComments first saw `root` as the registry's current root (0 = never).
    function rootSeenAt(uint256 root) external view returns (uint64) {
        return _getStorage().rootSeenAt[root];
    }

    /// @notice The EIP-712 domain separator `postSigned` signatures are checked against.
    function DOMAIN_SEPARATOR() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Internals
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev The one write path for both modes, so their checks can't drift apart.
    function _store(
        bytes32 entityHash,
        string calldata content,
        uint256 parentId,
        bytes32 pseudonym,
        uint8 mode,
        uint8 postIndex
    ) internal returns (uint256 id) {
        AnonCommentsStorage storage $ = _getStorage();
        _validate($, entityHash, content, parentId);

        id = ++$.commentCount;
        $.comments[id] = AnonComment({
            entityHash: entityHash,
            pseudonym: pseudonym,
            parentId: parentId,
            content: content,
            timestamp: uint64(block.timestamp),
            mode: mode,
            postIndex: postIndex,
            exists: true
        });
        $.entityComments[entityHash].push(id);

        emit AnonCommentCreated(id, entityHash, pseudonym, parentId, mode);
    }

    function _validate(AnonCommentsStorage storage $, bytes32 entityHash, string calldata content, uint256 parentId)
        internal
        view
    {
        uint256 len = bytes(content).length;
        if (len == 0) revert EmptyContent();
        if (len > MAX_CONTENT_LENGTH) revert TooLong();
        if (parentId != 0) {
            AnonComment storage parent = $.comments[parentId];
            if (!parent.exists) revert ParentNotFound();
            if (parent.entityHash != entityHash) revert ParentEntityMismatch();
        }
    }

    /// @dev `MembershipRegistry` keeps `knownRoot` but no timestamp per root, so the
    ///      age is measured from when this contract first saw the root as current
    ///      (`syncRoot` or a `postProven` against it). The current root is always
    ///      accepted. A non-current root is accepted only if it was stamped and the
    ///      stamp is at most `rootMaxAge` old; a root replaced before anyone stamped
    ///      it is rejected (fails closed).
    function _checkRoot(AnonCommentsStorage storage $, uint256 root) internal {
        IMembershipRoots m = $.membership;
        if (address(m) == address(0)) revert MembershipNotSet();
        if (!m.knownRoot(root)) revert UnknownRoot();
        if (root == m.membershipRoot()) {
            _stampCurrentRoot($, root);
            return;
        }
        uint64 seenAt = $.rootSeenAt[root];
        if (seenAt == 0 || block.timestamp - seenAt > $.rootMaxAge) revert RootExpired();
    }

    function _stampCurrentRoot(AnonCommentsStorage storage $, uint256 root) internal {
        if ($.rootSeenAt[root] == 0) {
            uint64 nowTs = uint64(block.timestamp);
            $.rootSeenAt[root] = nowTs;
            emit RootSeen(root, nowTs);
        }
    }

    function _getStorage() private pure returns (AnonCommentsStorage storage $) {
        assembly {
            $.slot := ANON_COMMENTS_STORAGE_LOCATION
        }
    }
}
