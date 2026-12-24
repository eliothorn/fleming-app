"use client";
// Shown in place of the dashboard when something on it breaks, so nobody is left
// looking at a white page. Try again draws it from the start.
import { useEffect } from "react";

export default function OfficeError({ error, reset }) {
  useEffect(() => { console.error("[office]", error); }, [error]);
  return (
    <div className="of of-gate">
      <main>
        <div className="brand"><span className="of-logo" aria-hidden="true" /><div><h1>Office dashboard</h1><p>Stephen Fleming Realty</p></div></div>
        <div className="stopped" role="alert">
          <p>Something on this page went wrong, so it couldn&apos;t be shown. Buildium and your email haven&apos;t been changed by this.</p>
          <button className="of-btn main" onClick={() => reset()}>Try again</button>
          <a className="of-btn" href="/office">Open the To-do list</a>
        </div>
      </main>
    </div>
  );
}
