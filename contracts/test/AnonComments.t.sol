// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../src/AnonComments.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {OwnableUpgradeable} from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";

contract MockPostVerifier is IPostVerifier {
    bool public result = true;

    function setResult(bool r) external {
        result = r;
    }

    function verifyProof(uint256[2] calldata, uint256[2][2] calldata, uint256[2] calldata, uint256[6] calldata)
        external
        view
        returns (bool)
    {
        return result;
    }
}

contract MockMembership is IMembershipRoots {
    mapping(uint256 => bool) public knownRoot;
    uint256 public membershipRoot;

    function setRoot(uint256 root) external {
        membershipRoot = root;
        knownRoot[root] = true;
    }
}

contract AnonCommentsTest is Test {
    AnonComments internal anon;
    MockPostVerifier internal verifier;
    MockMembership internal registry;

    address internal owner = address(this);
    address internal relayer = makeAddr("relayer");
    address internal relayer2 = makeAddr("relayer2");
    address internal stranger = makeAddr("stranger");

    uint256 internal handleKey = 0xA11CE;
    uint256 internal handle2Key = 0xB0B;
    address internal handle;
    address internal handle2;

    bytes32 internal constant ENTITY_A = keccak256("entity:a");
    bytes32 internal constant ENTITY_B = keccak256("entity:b");
    uint256 internal constant ROOT_MAX_AGE = 30 days;
    uint256 internal constant ROOT1 = 111;
    uint256 internal constant ROOT2 = 222;

    function setUp() public {
        vm.warp(1_800_000_000);
        handle = vm.addr(handleKey);
        handle2 = vm.addr(handle2Key);

        AnonComments impl = new AnonComments();
        ERC1967Proxy proxy =
            new ERC1967Proxy(address(impl), abi.encodeCall(AnonComments.initialize, (owner, relayer, ROOT_MAX_AGE)));
        anon = AnonComments(address(proxy));

        verifier = new MockPostVerifier();
        registry = new MockMembership();
        registry.setRoot(ROOT1);
    }

    // ─── helpers ────────────────────────────────────────────────────────────

    function _sign(
        uint256 key,
        bytes32 entityHash,
        string memory content,
        uint256 parentId,
        uint256 nonce,
        uint256 deadline
    ) internal view returns (bytes memory) {
        bytes32 structHash = keccak256(
            abi.encode(anon.ANON_POST_TYPEHASH(), entityHash, keccak256(bytes(content)), parentId, nonce, deadline)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", anon.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _postSigned(uint256 key, bytes32 entityHash, string memory content, uint256 parentId, uint256 nonce)
        internal
        returns (uint256)
    {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(key, entityHash, content, parentId, nonce, deadline);
        vm.prank(relayer);
        return anon.postSigned(entityHash, content, parentId, vm.addr(key), nonce, deadline, sig);
    }

    function _enableProven() internal {
        anon.setPostVerifier(address(verifier));
        anon.setMembership(address(registry));
    }

    function _pub(bytes32 entityHash, uint256 parentId, string memory content, uint256 nullifier, uint256 postIndex)
        internal
        view
        returns (uint256[6] memory p)
    {
        uint256 field = anon.SNARK_SCALAR_FIELD();
        p[0] = registry.membershipRoot();
        p[1] = uint256(keccak256("pseudonym"));
        p[2] = nullifier;
        p[3] = uint256(keccak256(abi.encode(entityHash))) % field;
        p[4] = uint256(keccak256(abi.encode(entityHash, parentId, content))) % field;
        p[5] = postIndex;
    }

    function _postProven(bytes32 entityHash, string memory content, uint256 parentId, uint256[6] memory p)
        internal
        returns (uint256)
    {
        uint256[2] memory a;
        uint256[2][2] memory b;
        uint256[2] memory c;
        return anon.postProven(entityHash, content, parentId, a, b, c, p);
    }

    // ─── setup / storage ────────────────────────────────────────────────────

    function test_initialState() public view {
        assertEq(anon.owner(), owner);
        assertEq(anon.relayer(), relayer);
        assertEq(anon.rootMaxAge(), ROOT_MAX_AGE);
        assertEq(anon.postVerifier(), address(0));
        assertEq(anon.membership(), address(0));
        assertEq(anon.commentCount(), 0);
        assertEq(
            anon.ANON_POST_TYPEHASH(),
            keccak256(
                "AnonPost(bytes32 entityHash,bytes32 contentHash,uint256 parentId,uint256 nonce,uint256 deadline)"
            )
        );
        (, string memory name, string memory version, uint256 chainId, address verifying,,) = anon.eip712Domain();
        assertEq(name, "AnonComments");
        assertEq(version, "1");
        assertEq(chainId, block.chainid);
        assertEq(verifying, address(anon));
        bytes32 expectedDomain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("AnonComments"),
                keccak256("1"),
                block.chainid,
                address(anon)
            )
        );
        assertEq(anon.DOMAIN_SEPARATOR(), expectedDomain);
    }

    function test_storageSlotIsErc7201() public pure {
        bytes32 expected =
            keccak256(abi.encode(uint256(keccak256("pooter.storage.AnonComments")) - 1)) & ~bytes32(uint256(0xff));
        assertEq(expected, 0x3ad43f6c3e0de693c330cedf553ca498cfc278b6b08556d8e1bd50c21868ae00);
    }

    function test_relayerStoredInNamespace() public view {
        bytes32 slot = 0x3ad43f6c3e0de693c330cedf553ca498cfc278b6b08556d8e1bd50c21868ae00;
        assertEq(address(uint160(uint256(vm.load(address(anon), slot)))), relayer);
    }

    function test_cannotReinitialize() public {
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        anon.initialize(stranger, stranger, 1);
    }

    function test_implementationCannotBeInitialized() public {
        AnonComments impl = new AnonComments();
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        impl.initialize(owner, relayer, 1);
    }

    function test_upgradeOnlyOwner() public {
        AnonComments next = new AnonComments();
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, stranger));
        anon.upgradeToAndCall(address(next), "");

        uint256 id = _postSigned(handleKey, ENTITY_A, "before upgrade", 0, 1);
        anon.upgradeToAndCall(address(next), "");
        assertEq(anon.getComment(id).content, "before upgrade");
        assertEq(anon.relayer(), relayer);
    }

    // ─── postSigned ─────────────────────────────────────────────────────────

    function test_postSignedStoresAndEmits() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(handleKey, ENTITY_A, "hello", 0, 42, deadline);
        bytes32 pseudonym = bytes32(uint256(uint160(handle)));

        vm.expectEmit(true, true, true, true, address(anon));
        emit AnonComments.AnonCommentCreated(1, ENTITY_A, pseudonym, 0, 1);
        vm.prank(relayer);
        uint256 id = anon.postSigned(ENTITY_A, "hello", 0, handle, 42, deadline, sig);

        assertEq(id, 1);
        AnonComments.AnonComment memory c = anon.getComment(id);
        assertEq(c.entityHash, ENTITY_A);
        assertEq(c.pseudonym, pseudonym);
        assertEq(c.parentId, 0);
        assertEq(c.content, "hello");
        assertEq(c.timestamp, block.timestamp);
        assertEq(c.mode, 1);
        assertEq(c.postIndex, 0);
        assertTrue(c.exists);
        assertTrue(anon.usedNonce(handle, 42));
        assertEq(anon.getEntityCommentCount(ENTITY_A), 1);
    }

    /// §2f.9: mode is always 1, postIndex always 0, whatever is sent.
    function test_postSignedModeAlwaysOne() public {
        for (uint256 i = 1; i <= 3; i++) {
            uint256 id = _postSigned(handleKey, ENTITY_A, "post", 0, i);
            assertEq(anon.getComment(id).mode, 1);
            assertEq(anon.getComment(id).postIndex, 0);
        }
    }

    /// §2f.3: changing the handle invalidates the signature.
    function test_postSignedRejectsSwappedHandle() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(handleKey, ENTITY_A, "hello", 0, 1, deadline);
        vm.prank(relayer);
        vm.expectRevert(AnonComments.InvalidSignature.selector);
        anon.postSigned(ENTITY_A, "hello", 0, handle2, 1, deadline, sig);
    }

    function test_postSignedRejectsAlteredFields() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(handleKey, ENTITY_A, "hello", 0, 1, deadline);

        vm.startPrank(relayer);
        vm.expectRevert(AnonComments.InvalidSignature.selector);
        anon.postSigned(ENTITY_A, "hellO", 0, handle, 1, deadline, sig);
        vm.expectRevert(AnonComments.InvalidSignature.selector);
        anon.postSigned(ENTITY_B, "hello", 0, handle, 2, deadline, sig);
        vm.expectRevert(AnonComments.InvalidSignature.selector);
        anon.postSigned(ENTITY_A, "hello", 0, handle, 3, deadline, sig);
        vm.expectRevert(AnonComments.InvalidSignature.selector);
        anon.postSigned(ENTITY_A, "hello", 0, handle, 1, deadline + 1, sig);
        vm.stopPrank();
    }

    function test_postSignedRejectsMalformedSigAndZeroHandle() public {
        uint256 deadline = block.timestamp + 1 hours;
        vm.startPrank(relayer);
        vm.expectRevert(AnonComments.InvalidSignature.selector);
        anon.postSigned(ENTITY_A, "hello", 0, address(0), 1, deadline, new bytes(65));
        vm.expectRevert(AnonComments.InvalidSignature.selector);
        anon.postSigned(ENTITY_A, "hello", 0, handle, 2, deadline, hex"1234");
        vm.stopPrank();
    }

    /// §2f.4: replay reverts.
    function test_postSignedReplayReverts() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(handleKey, ENTITY_A, "hello", 0, 7, deadline);
        vm.prank(relayer);
        anon.postSigned(ENTITY_A, "hello", 0, handle, 7, deadline, sig);

        vm.prank(relayer);
        vm.expectRevert(AnonComments.NonceUsed.selector);
        anon.postSigned(ENTITY_A, "hello", 0, handle, 7, deadline, sig);
    }

    /// §2f.10: two posts from one handle land in either order (unordered nonces).
    function test_twoNoncesEitherOrder() public {
        uint256 deadline = block.timestamp + 1 hours;
        uint256 nonceA = uint256(keccak256("a"));
        uint256 nonceB = uint256(keccak256("b"));
        bytes memory sigA = _sign(handleKey, ENTITY_A, "first", 0, nonceA, deadline);
        bytes memory sigB = _sign(handleKey, ENTITY_A, "second", 0, nonceB, deadline);

        uint256 snap = vm.snapshotState();
        vm.startPrank(relayer);
        anon.postSigned(ENTITY_A, "first", 0, handle, nonceA, deadline, sigA);
        anon.postSigned(ENTITY_A, "second", 0, handle, nonceB, deadline, sigB);
        vm.stopPrank();
        assertEq(anon.getEntityCommentCount(ENTITY_A), 2);

        vm.revertToState(snap);
        vm.startPrank(relayer);
        anon.postSigned(ENTITY_A, "second", 0, handle, nonceB, deadline, sigB);
        anon.postSigned(ENTITY_A, "first", 0, handle, nonceA, deadline, sigA);
        vm.stopPrank();
        assertEq(anon.getEntityCommentCount(ENTITY_A), 2);
        assertEq(anon.getComment(1).content, "second");
        assertEq(anon.getComment(2).content, "first");
    }

    function test_sameNonceDifferentHandlesIndependent() public {
        _postSigned(handleKey, ENTITY_A, "a", 0, 5);
        _postSigned(handle2Key, ENTITY_A, "b", 0, 5);
        assertTrue(anon.usedNonce(handle, 5));
        assertTrue(anon.usedNonce(handle2, 5));
    }

    function test_postSignedExpiredDeadline() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(handleKey, ENTITY_A, "hello", 0, 1, deadline);

        vm.warp(deadline); // inclusive: still fine at the deadline
        vm.prank(relayer);
        anon.postSigned(ENTITY_A, "hello", 0, handle, 1, deadline, sig);

        bytes memory sig2 = _sign(handleKey, ENTITY_A, "hello", 0, 2, deadline);
        vm.warp(deadline + 1);
        vm.prank(relayer);
        vm.expectRevert(AnonComments.DeadlineExpired.selector);
        anon.postSigned(ENTITY_A, "hello", 0, handle, 2, deadline, sig2);
    }

    function test_postSignedNonRelayerReverts() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(handleKey, ENTITY_A, "hello", 0, 1, deadline);
        vm.prank(stranger);
        vm.expectRevert(AnonComments.NotRelayer.selector);
        anon.postSigned(ENTITY_A, "hello", 0, handle, 1, deadline, sig);

        // the handle itself can't bypass the relayer either
        vm.prank(handle);
        vm.expectRevert(AnonComments.NotRelayer.selector);
        anon.postSigned(ENTITY_A, "hello", 0, handle, 1, deadline, sig);
    }

    /// §2f.12
    function test_relayerRotation() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, stranger));
        anon.setRelayer(stranger);

        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, relayer));
        anon.setRelayer(relayer2);

        vm.expectEmit(true, true, false, false, address(anon));
        emit AnonComments.RelayerChanged(relayer, relayer2);
        anon.setRelayer(relayer2);
        assertEq(anon.relayer(), relayer2);

        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(handleKey, ENTITY_A, "hello", 0, 1, deadline);
        vm.prank(relayer);
        vm.expectRevert(AnonComments.NotRelayer.selector);
        anon.postSigned(ENTITY_A, "hello", 0, handle, 1, deadline, sig);

        vm.prank(relayer2);
        anon.postSigned(ENTITY_A, "hello", 0, handle, 1, deadline, sig);
        assertEq(anon.commentCount(), 1);
    }

    // ─── _store checks (both modes) ─────────────────────────────────────────

    function test_emptyContentReverts() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(handleKey, ENTITY_A, "", 0, 1, deadline);
        vm.prank(relayer);
        vm.expectRevert(AnonComments.EmptyContent.selector);
        anon.postSigned(ENTITY_A, "", 0, handle, 1, deadline, sig);
    }

    function test_contentLengthBounds() public {
        string memory max = string(new bytes(2000));
        uint256 id = _postSigned(handleKey, ENTITY_A, max, 0, 1);
        assertEq(bytes(anon.getComment(id).content).length, 2000);

        string memory tooLong = string(new bytes(2001));
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(handleKey, ENTITY_A, tooLong, 0, 2, deadline);
        vm.prank(relayer);
        vm.expectRevert(AnonComments.TooLong.selector);
        anon.postSigned(ENTITY_A, tooLong, 0, handle, 2, deadline, sig);
    }

    function test_replyInSameEntity() public {
        uint256 parent = _postSigned(handleKey, ENTITY_A, "parent", 0, 1);
        uint256 child = _postSigned(handle2Key, ENTITY_A, "child", parent, 2);
        assertEq(anon.getComment(child).parentId, parent);
    }

    function test_parentInOtherEntityReverts() public {
        uint256 parent = _postSigned(handleKey, ENTITY_A, "parent", 0, 1);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(handleKey, ENTITY_B, "reply", parent, 2, deadline);
        vm.prank(relayer);
        vm.expectRevert(AnonComments.ParentEntityMismatch.selector);
        anon.postSigned(ENTITY_B, "reply", parent, handle, 2, deadline, sig);
    }

    function test_missingParentReverts() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sign(handleKey, ENTITY_A, "reply", 99, 1, deadline);
        vm.prank(relayer);
        vm.expectRevert(AnonComments.ParentNotFound.selector);
        anon.postSigned(ENTITY_A, "reply", 99, handle, 1, deadline, sig);
    }

    // ─── reads ──────────────────────────────────────────────────────────────

    function test_readsPagination() public {
        for (uint256 i = 1; i <= 5; i++) {
            _postSigned(handleKey, ENTITY_A, "a", 0, i);
        }
        _postSigned(handleKey, ENTITY_B, "b", 0, 100);

        assertEq(anon.getEntityCommentCount(ENTITY_A), 5);
        assertEq(anon.getEntityCommentCount(ENTITY_B), 1);
        uint256[] memory page = anon.getEntityComments(ENTITY_A, 1, 2);
        assertEq(page.length, 2);
        assertEq(page[0], 2);
        assertEq(page[1], 3);
        assertEq(anon.getEntityComments(ENTITY_A, 4, 10).length, 1);
        assertEq(anon.getEntityComments(ENTITY_A, 5, 10).length, 0);
        assertEq(anon.getEntityComments(ENTITY_A, 0, type(uint256).max).length, 5);
        assertEq(anon.getEntityComments(ENTITY_B, 0, 10)[0], 6);
    }

    function test_getCommentMissingReverts() public {
        vm.expectRevert(AnonComments.CommentNotFound.selector);
        anon.getComment(1);
        vm.expectRevert(AnonComments.CommentNotFound.selector);
        anon.getComment(0);
    }

    // ─── owner setters ──────────────────────────────────────────────────────

    function test_ownerSetters() public {
        vm.startPrank(stranger);
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, stranger));
        anon.setPostVerifier(address(verifier));
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, stranger));
        anon.setMembership(address(registry));
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, stranger));
        anon.setRootMaxAge(1);
        vm.stopPrank();

        vm.expectEmit(true, true, false, false, address(anon));
        emit AnonComments.PostVerifierChanged(address(0), address(verifier));
        anon.setPostVerifier(address(verifier));
        vm.expectEmit(true, true, false, false, address(anon));
        emit AnonComments.MembershipChanged(address(0), address(registry));
        anon.setMembership(address(registry));
        vm.expectEmit(false, false, false, true, address(anon));
        emit AnonComments.RootMaxAgeChanged(ROOT_MAX_AGE, 7 days);
        anon.setRootMaxAge(7 days);

        assertEq(anon.postVerifier(), address(verifier));
        assertEq(anon.membership(), address(registry));
        assertEq(anon.rootMaxAge(), 7 days);
    }

    // ─── postProven ─────────────────────────────────────────────────────────

    function test_postProvenDisabledByDefault() public {
        anon.setMembership(address(registry));
        uint256[6] memory p = _pub(ENTITY_A, 0, "proven", 1, 0);
        vm.expectRevert(AnonComments.ProvenPostingDisabled.selector);
        _postProven(ENTITY_A, "proven", 0, p);
    }

    function test_postProvenMembershipNotSet() public {
        anon.setPostVerifier(address(verifier));
        uint256[6] memory p = _pub(ENTITY_A, 0, "proven", 1, 0);
        vm.expectRevert(AnonComments.MembershipNotSet.selector);
        _postProven(ENTITY_A, "proven", 0, p);
    }

    function test_postProvenSuccess() public {
        _enableProven();
        uint256[6] memory p = _pub(ENTITY_A, 0, "proven", 77, 3);

        vm.expectEmit(true, true, true, true, address(anon));
        emit AnonComments.AnonCommentCreated(1, ENTITY_A, bytes32(p[1]), 0, 2);
        vm.prank(stranger); // anyone may call
        uint256 id = _postProven(ENTITY_A, "proven", 0, p);

        AnonComments.AnonComment memory c = anon.getComment(id);
        assertEq(c.entityHash, ENTITY_A);
        assertEq(c.pseudonym, bytes32(p[1]));
        assertEq(c.content, "proven");
        assertEq(c.mode, 2);
        assertEq(c.postIndex, 3);
        assertTrue(anon.postNullifierSpent(ENTITY_A, 77));
        assertEq(anon.rootSeenAt(ROOT1), block.timestamp);
    }

    function test_postProvenReplyAndMixedThread() public {
        _enableProven();
        uint256 parent = _postSigned(handleKey, ENTITY_A, "signed parent", 0, 1);
        uint256[6] memory p = _pub(ENTITY_A, parent, "proven reply", 1, 0);
        uint256 id = _postProven(ENTITY_A, "proven reply", parent, p);
        assertEq(anon.getComment(id).parentId, parent);
        assertEq(anon.getEntityCommentCount(ENTITY_A), 2);
    }

    /// §3f.5: proof for content X submitted with content Y.
    function test_postProvenContentMismatch() public {
        _enableProven();
        uint256[6] memory p = _pub(ENTITY_A, 0, "content X", 1, 0);
        vm.expectRevert(AnonComments.ContentMismatch.selector);
        _postProven(ENTITY_A, "content Y", 0, p);
    }

    function test_postProvenContentBindsParent() public {
        _enableProven();
        uint256 parent = _postSigned(handleKey, ENTITY_A, "parent", 0, 1);
        uint256[6] memory p = _pub(ENTITY_A, 0, "reply", 1, 0); // proof made for top level
        vm.expectRevert(AnonComments.ContentMismatch.selector);
        _postProven(ENTITY_A, "reply", parent, p);
    }

    function test_postProvenEntityExtMismatch() public {
        _enableProven();
        uint256[6] memory p = _pub(ENTITY_A, 0, "x", 1, 0);
        p[4] = uint256(keccak256(abi.encode(ENTITY_B, uint256(0), "x"))) % anon.SNARK_SCALAR_FIELD();
        vm.expectRevert(AnonComments.EntityExtMismatch.selector);
        _postProven(ENTITY_B, "x", 0, p);
    }

    function test_postProvenUnknownRoot() public {
        _enableProven();
        uint256[6] memory p = _pub(ENTITY_A, 0, "x", 1, 0);
        p[0] = 999;
        vm.expectRevert(AnonComments.UnknownRoot.selector);
        _postProven(ENTITY_A, "x", 0, p);
    }

    function test_postProvenOldRoot() public {
        _enableProven();
        anon.syncRoot(); // stamps ROOT1 now
        uint64 stamped = anon.rootSeenAt(ROOT1);
        assertEq(stamped, block.timestamp);

        registry.setRoot(ROOT2);
        uint256[6] memory p = _pub(ENTITY_A, 0, "x", 1, 0);
        p[0] = ROOT1;

        // still within max age: accepted
        vm.warp(stamped + ROOT_MAX_AGE);
        _postProven(ENTITY_A, "x", 0, p);

        // older than max age: rejected
        vm.warp(stamped + ROOT_MAX_AGE + 1);
        p[2] = 2;
        vm.expectRevert(AnonComments.RootExpired.selector);
        _postProven(ENTITY_A, "x", 0, p);

        // the current root is always accepted
        p[0] = ROOT2;
        _postProven(ENTITY_A, "x", 0, p);
    }

    function test_postProvenUnstampedReplacedRootRejected() public {
        _enableProven();
        registry.setRoot(ROOT2); // ROOT1 replaced before anyone stamped it
        uint256[6] memory p = _pub(ENTITY_A, 0, "x", 1, 0);
        p[0] = ROOT1;
        vm.expectRevert(AnonComments.RootExpired.selector);
        _postProven(ENTITY_A, "x", 0, p);
    }

    function test_syncRootRequiresMembership() public {
        vm.expectRevert(AnonComments.MembershipNotSet.selector);
        anon.syncRoot();
    }

    function test_postProvenIndexOutOfRange() public {
        _enableProven();
        uint256[6] memory p = _pub(ENTITY_A, 0, "x", 1, 31);
        _postProven(ENTITY_A, "x", 0, p);

        p = _pub(ENTITY_A, 0, "x", 2, 32);
        vm.expectRevert(AnonComments.PostIndexOutOfRange.selector);
        _postProven(ENTITY_A, "x", 0, p);

        p = _pub(ENTITY_A, 0, "x", 3, anon.SNARK_SCALAR_FIELD() - 1);
        vm.expectRevert(AnonComments.PostIndexOutOfRange.selector);
        _postProven(ENTITY_A, "x", 0, p);
    }

    /// §3f.2
    function test_postProvenNullifierReuse() public {
        _enableProven();
        uint256[6] memory p = _pub(ENTITY_A, 0, "x", 5, 0);
        _postProven(ENTITY_A, "x", 0, p);
        vm.expectRevert(AnonComments.NullifierUsed.selector);
        _postProven(ENTITY_A, "x", 0, p);

        // nullifier spend is per entity
        uint256[6] memory pb = _pub(ENTITY_B, 0, "x", 5, 0);
        _postProven(ENTITY_B, "x", 0, pb);
    }

    function test_postProvenVerifierFalse() public {
        _enableProven();
        verifier.setResult(false);
        uint256[6] memory p = _pub(ENTITY_A, 0, "x", 1, 0);
        vm.expectRevert(AnonComments.InvalidProof.selector);
        _postProven(ENTITY_A, "x", 0, p);
        assertFalse(anon.postNullifierSpent(ENTITY_A, 1));
    }

    function test_postProvenStoreChecks() public {
        _enableProven();
        uint256[6] memory p = _pub(ENTITY_A, 0, "", 1, 0);
        vm.expectRevert(AnonComments.EmptyContent.selector);
        _postProven(ENTITY_A, "", 0, p);

        string memory tooLong = string(new bytes(2001));
        p = _pub(ENTITY_A, 0, tooLong, 1, 0);
        vm.expectRevert(AnonComments.TooLong.selector);
        _postProven(ENTITY_A, tooLong, 0, p);

        uint256 parentB = _postSigned(handleKey, ENTITY_B, "b", 0, 1);
        p = _pub(ENTITY_A, parentB, "x", 1, 0);
        vm.expectRevert(AnonComments.ParentEntityMismatch.selector);
        _postProven(ENTITY_A, "x", parentB, p);
    }

    function test_disablingVerifierStopsProven() public {
        _enableProven();
        anon.setPostVerifier(address(0));
        uint256[6] memory p = _pub(ENTITY_A, 0, "x", 1, 0);
        vm.expectRevert(AnonComments.ProvenPostingDisabled.selector);
        _postProven(ENTITY_A, "x", 0, p);
    }

    // ─── fuzz ───────────────────────────────────────────────────────────────

    function testFuzz_postSignedAnyNonce(uint256 nonce, uint8 len) public {
        vm.assume(len > 0);
        string memory content = string(new bytes(len));
        uint256 id = _postSigned(handleKey, ENTITY_A, content, 0, nonce);
        assertEq(anon.getComment(id).mode, 1);
        assertTrue(anon.usedNonce(handle, nonce));
    }
}
