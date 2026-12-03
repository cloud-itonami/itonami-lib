import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useOsdkAction } from "@osdk/react";
import { useOsdkTheme } from "@osdk/react-components/experimental/theme";
import { createReview } from "../ontology/sdk/index";

export function Review() {
  const { resolvedTheme, setTheme } = useOsdkTheme();
  const { validateAction, applyAction } = useOsdkAction(createReview);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const pending = useRef(false);
  const approved = useRef<createReview.Params | null>(null);
  const nextId = useRef(0);
  const [summary, setSummary] = useState("");
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  async function openPreview() {
    if (composing.current || pending.current || dialog.current?.open) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    const params = Object.freeze({ reviewId: String(++nextId.current), summary: summary.trim() });
    try {
      const result = await validateAction(params);
      if (result?.result === "INVALID") {
        setError("Enter a review summary of 1–180 characters.");
        input.current?.focus();
        return;
      }
      if (result?.result !== "VALID") throw new Error("No successful validation");
      // Store the exact parameters reviewed and consume them once on confirmation.
      approved.current = params;
      flushSync(() => setPreview(params.summary));
      dialog.current?.showModal();
    } catch {
      approved.current = null;
      setError("The review could not be validated. Try previewing again.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function applyPreview() {
    const params = approved.current;
    if (pending.current || !dialog.current?.open || !params) return;
    approved.current = null;
    pending.current = true;
    dialog.current.close();
    setBusy(true);
    try {
      await applyAction(params);
      setStatus("Review applied in this session: " + params.summary);
    } catch {
      setError("Apply failed. Preview the review again before retrying.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <main id="main" tabIndex={-1}>
        <header>
          <h1>Review workspace</h1>
          <button type="button" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
            Use {resolvedTheme === "dark" ? "light" : "dark"} theme
          </button>
        </header>
        <section className="panel">
          <h2>Record a review</h2>
          <p>Try the offline workflow. Reviews are kept only for this session.</p>
          <label htmlFor="summary">Review summary</label>
          <input id="summary" ref={input} value={summary} maxLength={180} aria-required="true"
            aria-invalid={error ? true : undefined} aria-describedby={error ? "review-error" : undefined}
            onChange={(event) => { setSummary(event.currentTarget.value); setError(""); }}
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={() => { composing.current = false; }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
              event.preventDefault();
              void openPreview();
            }} />
          <button type="button" aria-disabled={busy} onClick={() => void openPreview()}>
            Preview review
          </button>
          <p id="review-error" role="alert">{error}</p>
          <p role="status">{status}</p>
        </section>
      </main>
      <dialog ref={dialog} aria-labelledby="preview-title" onClose={() => {
        if (!dialog.current?.open) approved.current = null;
      }}>
        <h1 id="preview-title">Apply this review?</h1>
        <p>{preview}</p>
        <div className="dialog-actions">
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="button" onClick={() => void applyPreview()}>Apply review</button>
        </div>
      </dialog>
    </>
  );
}
