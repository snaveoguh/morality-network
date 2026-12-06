import Link from "next/link";

import type { AdminAccess } from "@/lib/coop-admin/access";

/** What a visitor sees when they cannot use the console. Never shows data. */
export function AccessNotice({ access }: { access: Exclude<AdminAccess, { status: "ok" }> }) {
  const copy = {
    "signed-out": {
      title: "Sign in to continue",
      body: "The console is for the society's officers. Sign in with your account email first.",
    },
    forbidden: {
      title: "No console access",
      body: "Your account is signed in but has no console role. Ask the secretary to grant one.",
    },
    "not-installed": {
      title: "Console not set up",
      body: "The console tables are not on this database yet. Apply migration 019 and grant the first admin by hand.",
    },
  }[access.status];

  return (
    <section className="card card-pad max-w-xl">
      <h1 className="news-label text-[24px] text-[var(--ink)]">{copy.title}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-[var(--ink-light)]">{copy.body}</p>
      {access.status === "signed-out" && (
        <Link
          href="/account"
          className="mt-4 inline-block rounded-full bg-[var(--ink)] px-5 py-2.5 text-[13px] text-[var(--paper)] transition-opacity hover:opacity-80"
        >
          Sign in
        </Link>
      )}
    </section>
  );
}
