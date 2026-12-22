"use client";

/**
 * The door to the whole notepad (mig 249).
 *
 * The only thing the page renders when a notepad is shut. There is
 * genuinely nothing behind it: the tree was never read, so this
 * component has no list to hide and no titles to blur. That is the
 * point of moving the lock to the front.
 *
 * Its own component, with its own few lines of CSS, rather than a
 * branch inside NotesClient — which carries the editor, the undo
 * stack, the autosave timer, the whole tree and a long stylesheet,
 * none of which should be shipped to a browser that has not said the
 * word yet.
 *
 * It deliberately does NOT hide the app's sidebar the way the notepad
 * does. Somebody who cannot get in needs somewhere else to go, and a
 * lock screen with no way off it reads as the app having broken.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { unlockNotepadAction } from "./actions";

export function NotesGate({ back }: { back?: string | null }) {
  const router = useRouter();
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  // Straight into the box: he came here to type a password, and a
  // password screen you have to click first is just a wall.
  useEffect(() => { field.current?.focus(); }, []);

  const go = async () => {
    if (!pw || busy) return;
    setBusy(true);
    setWhy(null);
    const r = await unlockNotepadAction(pw);
    if (r.ok) {
      // A full reload, not a state flip: the tree and the settings
      // were never fetched, so the server has to run the page again
      // now that it is allowed to read them. Stays busy on purpose —
      // re-enabling the box under a page that is already on its way
      // invites a second password into the void.
      router.refresh();
      return;
    }
    setBusy(false);
    setWhy(r.error);
    setPw("");
    field.current?.focus();
  };

  return (
    <>
      <style>{`
.ng {
  max-width: 400px; margin: 0 auto; padding: 11vh 20px 40px; text-align: center;
}
.ng-ico { font-size: 46px; line-height: 1; margin-bottom: 14px; }
.ng h1 {
  font-size: 23px; font-weight: 800; letter-spacing: -0.4px; margin: 0 0 8px;
}
.ng p { font-size: 13.5px; line-height: 1.7; color: var(--muted); margin: 0 0 18px; }
.ng-form { display: flex; flex-direction: column; gap: 10px; }
.ng-form input {
  width: 100%; padding: 11px 13px; border-radius: 10px;
  border: 1px solid var(--border); background: var(--surface); color: var(--text);
  /* 16px, or iOS zooms the page in on focus and will not zoom back —
     and a password box is the worst place in the app for that, since
     there is nothing else on screen to pan back to. */
  font: inherit; font-size: 16px; letter-spacing: 0.08em;
}
.ng-form input:focus {
  outline: none; border-color: color-mix(in srgb, var(--gold) 65%, var(--border));
}
.ng-cta {
  padding: 11px 16px; border-radius: 10px; border: none; cursor: pointer;
  background: var(--gold-dark); color: #fff; font: inherit; font-weight: 800;
}
.ng-cta:disabled { opacity: 0.5; cursor: default; }
.ng-no {
  margin: 12px 0 0; font-size: 12.5px; font-weight: 700;
  color: var(--danger, #c0392b);
}
.ng-fine { margin: 22px 0 0; font-size: 11.5px; line-height: 1.6; opacity: 0.75; }
      `}</style>

      <div className="ng">
        <div className="ng-ico" aria-hidden>🔒</div>
        <h1>Notepad</h1>
        <p>
          This notepad is locked. Type your password to open it
          {back ? ", and the page you were sent to opens with it" : ""}.
        </p>
        <form className="ng-form" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <input
            ref={field}
            type="password"
            value={pw}
            onChange={(e) => { setPw(e.target.value); setWhy(null); }}
            placeholder="Password"
            aria-label="Password"
            autoComplete="off"
            disabled={busy}
          />
          <button type="submit" className="ng-cta" disabled={!pw || busy}>
            {busy ? "Opening…" : "Open"}
          </button>
        </form>
        {why && <p className="ng-no" role="alert">{why}</p>}
        <p className="ng-fine">
          Forgotten it? It cannot be looked up — only Daksh can take the lock
          off from the database.
        </p>
      </div>
    </>
  );
}
