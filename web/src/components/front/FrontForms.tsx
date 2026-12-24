"use client";

import { useState } from "react";

const FIELD =
  "w-full rounded-xl border border-[#77746d] bg-[var(--surface)] px-4 text-base text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]";
const BUTTON =
  "min-h-12 cursor-pointer rounded-xl bg-[var(--ink)] px-[22px] text-base font-semibold text-[var(--paper)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]";

/** Posts a form's fields as JSON; the form clears only once it has saved. */
function useJsonForm(url: string, success: string) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setNote("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      if (res.ok) {
        form.reset();
        setNote(success);
      } else if (res.status === 429) {
        setNote("That’s a lot of tries. Please wait an hour and try again.");
      } else {
        const data = await res.json().catch(() => null);
        setNote(data?.error ?? "Something went wrong. Please try again.");
      }
    } catch {
      setNote("We couldn’t reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  // Typing again clears the last message, so it never describes old input.
  const onInput = () => setNote("");
  // Browsers scroll only the caret into view, which can leave the rest of a
  // field under the phone tab bar. Not for buttons: moving one between press
  // and release makes the click miss.
  const onFocus = (e: React.FocusEvent<HTMLFormElement>) => {
    const field = e.target as HTMLElement;
    if (!field.matches("input, textarea")) return;
    requestAnimationFrame(() => field.scrollIntoView({ block: "nearest" }));
  };
  return { busy, note, form: { onSubmit, onInput, onFocus } };
}

export function SignUpForm() {
  const { busy, note, form } = useJsonForm(
    "/api/finds/subscribe",
    "You’re on the list. We’ll email you when the daily find starts.",
  );
  return (
    <form {...form} className="flex min-w-0 max-w-[520px] flex-[1_1_320px] flex-col gap-2">
      <label htmlFor="find-email" className="text-[15px] font-medium">
        Your email
      </label>
      <div className="flex flex-wrap gap-2.5">
        <div className="min-w-0 flex-[1_1_200px]">
          <input id="find-email" name="email" type="email" required maxLength={254} autoComplete="email" className={`${FIELD} h-12`} />
        </div>
        <button type="submit" disabled={busy} className={BUTTON}>
          Sign up
        </button>
      </div>
      <p role="status" className="min-h-5 text-sm text-[var(--ink-light)]">
        {note}
      </p>
    </form>
  );
}

export function LeadForm() {
  const { busy, note, form } = useJsonForm("/api/leads", "Thank you. We’ve got it, and we’ll take a look.");
  return (
    <form {...form} className="flex min-w-0 flex-[1.2_1_320px] flex-col gap-2">
      <label htmlFor="lead-what" className="text-[15px] font-medium">
        What happened?
      </label>
      <textarea id="lead-what" name="what" required minLength={10} maxLength={4000} rows={3} className={`${FIELD} resize-y py-3`} />
      <label htmlFor="lead-link" className="mt-2 text-[15px] font-medium">
        A link, if you have one
      </label>
      <input id="lead-link" name="link" type="url" maxLength={2000} className={`${FIELD} h-12`} />
      <button type="submit" disabled={busy} className={`${BUTTON} mt-2.5 self-start`}>
        Send the lead
      </button>
      <p role="status" className="min-h-5 text-sm text-[var(--ink-light)]">
        {note}
      </p>
    </form>
  );
}
