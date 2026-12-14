"use client";

// First-time explainer and seed creation (docs/PRIVACY_SPEC.md §2a, §2g).
// Order: wallet signature twice → if the two differ, a pooter.world PRF
// passkey → only if PRF is unavailable, a random seed with a forced backup
// download. Never silently use a seed the user can't regenerate.

import { useState } from "react";
import Link from "next/link";
import { useAccount, useChainId, useSignTypedData, useSwitchChain } from "wagmi";
import type { Hex } from "viem";
import { anonIdentityTypedData, ANON_IDENTITY_DOMAIN } from "@/lib/anon/typed-data";
import {
  createPrfPasskey,
  downloadBackup,
  parseBackup,
  passkeysAvailable,
  randomSeed,
  seedFromPasskey,
  seedFromWallet,
} from "@/lib/anon/seed";
import type { SeedRecord } from "@/lib/anon/store";

type Step = "explain" | "signing" | "passkey" | "backup";

export function AnonOptIn({
  onDone,
  onCancel,
}: {
  onDone: (record: SeedRecord) => Promise<void>;
  onCancel: () => void;
}) {
  const { isConnected } = useAccount();
  const chainId = useChainId();
  const { switchChainAsync } = useSwitchChain();
  const { signTypedDataAsync } = useSignTypedData();
  const [step, setStep] = useState<Step>("explain");
  const [error, setError] = useState<string | null>(null);
  const [backupSeed, setBackupSeed] = useState<Hex | null>(null);
  const [downloaded, setDownloaded] = useState(false);

  async function startWallet() {
    setError(null);
    setStep("signing");
    try {
      if (chainId !== ANON_IDENTITY_DOMAIN.chainId) {
        await switchChainAsync({ chainId: ANON_IDENTITY_DOMAIN.chainId });
      }
      const result = await seedFromWallet(() => signTypedDataAsync(anonIdentityTypedData()));
      if (result.deterministic) {
        await onDone({ seed: result.seed, source: "wallet" });
        return;
      }
      setStep(passkeysAvailable() ? "passkey" : "backup");
    } catch (e) {
      setError(e instanceof Error ? e.message.split("\n")[0] : "Signature cancelled");
      setStep("explain");
    }
  }

  async function choosePasskey(existing: boolean) {
    setError(null);
    try {
      let credentialId: string | undefined;
      if (!existing) {
        const created = await createPrfPasskey();
        if (!created) {
          setError("This browser or passkey can't derive a key (no PRF support). Use a backup file instead.");
          setStep("backup");
          return;
        }
        credentialId = created;
      }
      const result = await seedFromPasskey(credentialId);
      if (!result) {
        setError("The passkey didn't return a key. Use a backup file instead.");
        setStep("backup");
        return;
      }
      await onDone({ seed: result.seed, source: "passkey", credentialId: result.credentialId });
    } catch (e) {
      setError(e instanceof Error ? e.message.split("\n")[0] : "Passkey cancelled");
    }
  }

  function makeBackup() {
    const seed = backupSeed ?? randomSeed();
    setBackupSeed(seed);
    downloadBackup(seed);
    setDownloaded(true);
  }

  async function restore(file: File) {
    const seed = parseBackup(await file.text());
    if (!seed) {
      setError("That file isn't a pooter.world anonymous identity backup.");
      return;
    }
    await onDone({ seed, source: "backup" });
  }

  return (
    <div className="space-y-3 rounded-2xl bg-[var(--surface)] p-4 font-body-serif text-sm text-[var(--ink-light)] shadow-[var(--shadow-1)]">
      {step === "explain" || step === "signing" ? (
        <>
          <h4 className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--ink)]">
            Posting anonymously
          </h4>
          <p>
            Your post is signed by a handle made for this thread only (for example <em>ember-fox-41</em>) and sent
            by our relayer. Your wallet address is not on the post, and your handles in different threads can&apos;t
            be linked to each other.
          </p>
          <p>
            What isn&apos;t hidden: the relayer sees your IP address and when you post. Your writing style and posting
            times can still identify you. A handle can&apos;t be impersonated, but it doesn&apos;t prove you are a
            member, so posts show &ldquo;unverified handle&rdquo;.{" "}
            <Link href="/privacy" className="underline underline-offset-2">
              What is and isn&apos;t covered
            </Link>
            .
          </p>
          <p>
            Next your wallet asks you to sign a message <strong>twice</strong>. It costs nothing and sends nothing. The
            signature makes a key that stays on this device. Signing again on any device gets the same handles back.
            Only ever sign it on pooter.world.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              onClick={startWallet}
              disabled={!isConnected || step === "signing"}
              className="rounded-full bg-[var(--ink)] px-4 py-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--paper)] disabled:opacity-40"
            >
              {step === "signing" ? "Waiting for wallet…" : "Sign and continue"}
            </button>
            <button
              onClick={onCancel}
              className="rounded-full bg-[var(--paper-dark)] px-4 py-1.5 font-mono text-[10px] uppercase tracking-wider"
            >
              Not now
            </button>
            <label className="cursor-pointer font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)] underline underline-offset-2">
              Restore from backup file
              <input
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && void restore(e.target.files[0])}
              />
            </label>
          </div>
          {!isConnected && (
            <p className="font-mono text-[9px] text-[var(--ink-faint)]">Connect a wallet to create your identity.</p>
          )}
        </>
      ) : null}

      {step === "passkey" && (
        <>
          <h4 className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--ink)]">
            Your wallet gave two different signatures
          </h4>
          <p>
            Smart wallets often do this, so the signature can&apos;t rebuild your key later. Instead, use a
            pooter.world passkey. If it syncs (iCloud Keychain, Google Password Manager) your handles come back on any
            device.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => void choosePasskey(false)}
              className="rounded-full bg-[var(--ink)] px-4 py-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--paper)]"
            >
              Create a passkey
            </button>
            <button
              onClick={() => void choosePasskey(true)}
              className="rounded-full bg-[var(--paper-dark)] px-4 py-1.5 font-mono text-[10px] uppercase tracking-wider"
            >
              I already have one
            </button>
            <button
              onClick={onCancel}
              className="rounded-full bg-[var(--paper-dark)] px-4 py-1.5 font-mono text-[10px] uppercase tracking-wider"
            >
              Cancel
            </button>
          </div>
        </>
      )}

      {step === "backup" && (
        <>
          <h4 className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--ink)]">
            Back up your identity
          </h4>
          <p>
            Passkeys with key derivation aren&apos;t available here, so we&apos;ll make a random key and you must save
            it as a file before posting. <strong>If you lose the file, you lose your handles</strong>; nobody,
            including us, can recover them.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={makeBackup}
              className="rounded-full bg-[var(--ink)] px-4 py-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--paper)]"
            >
              {downloaded ? "Download again" : "Download backup file"}
            </button>
            <button
              onClick={() => backupSeed && void onDone({ seed: backupSeed, source: "backup" })}
              disabled={!downloaded || !backupSeed}
              className="rounded-full bg-[var(--paper-dark)] px-4 py-1.5 font-mono text-[10px] uppercase tracking-wider disabled:opacity-40"
            >
              I saved it, continue
            </button>
            <button
              onClick={onCancel}
              className="rounded-full bg-[var(--paper-dark)] px-4 py-1.5 font-mono text-[10px] uppercase tracking-wider"
            >
              Cancel
            </button>
          </div>
        </>
      )}

      {error && <p className="font-mono text-[9px] text-[var(--ink)]">{error}</p>}
    </div>
  );
}
