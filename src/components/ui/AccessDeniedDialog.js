"use client";

import { useEffect, useRef, useState } from "react";
import Button from "./Button";
import Icon from "./Icon";

/**
 * The red "Access required" popup.
 *
 * Shown whenever the server refuses a person because the agent belongs to
 * another role (HTTP 403, error.type "role_required" — see
 * lib/security/roleAccess.js), and when a chat answer carries `accessDenied`
 * (a portal refused this person). Mounted once in the app shell.
 *
 * Any code can open it: showAccessDenied({ message, requiredRole, portal }).
 * API responses are caught by a small fetch watcher, so no route caller has
 * to wire it by hand.
 */

const EVENT = "atlas:access-denied";

export function showAccessDenied(detail = {}) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(EVENT, { detail }));
}

/** True when a thrown/parsed API error is a role refusal (the popup handles it). */
export const isRoleRequired = (err) => err?.type === "role_required";

let watching = false;
function watchFetch() {
  if (watching || typeof window === "undefined" || typeof window.fetch !== "function") return;
  watching = true;
  const original = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const res = await original(...args);
    if (res.status === 403) {
      res
        .clone()
        .json()
        .then((d) => {
          if (d?.error?.type === "role_required") {
            showAccessDenied({ message: d.error.message, requiredRole: d.error.fields?.requiredRole || null });
          }
        })
        .catch(() => {});
    }
    return res;
  };
}

export default function AccessDeniedDialog() {
  const [info, setInfo] = useState(null);
  const okRef = useRef(null);

  useEffect(() => {
    watchFetch();
    const on = (e) => setInfo(e.detail || {});
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);

  useEffect(() => {
    if (!info) return;
    okRef.current?.focus();
    const onKey = (e) => e.key === "Escape" && setInfo(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [info]);

  if (!info) return null;
  const role = info.requiredRole || null;
  const message =
    info.message ||
    `You do not have access to do this.${role ? ` It is available to the ${role} role only.` : ""} Please request ${role ? `${role} ` : "the required "}access from your administrator first.`;

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center p-4">
      <div className="absolute inset-0 bg-navy-900/50" onClick={() => setInfo(null)} />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="access-denied-title"
        aria-describedby="access-denied-text"
        className="relative w-full max-w-md overflow-hidden rounded-xl border border-red-200 bg-surface shadow-xl dark:border-red-900"
      >
        <div className="flex items-center gap-3 bg-red-600 px-5 py-3 text-white">
          <span className="grid size-8 place-items-center rounded-full bg-white/20">
            <Icon name="alert" className="size-4" />
          </span>
          <h2 id="access-denied-title" className="text-base font-bold">
            Access required
          </h2>
        </div>
        <div className="space-y-3 px-5 py-4">
          <p id="access-denied-text" className="text-sm text-slate-700">
            {message}
          </p>
          {(role || info.portal) && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-800 dark:bg-red-950/40 dark:text-red-200">
              {role && (
                <>
                  <dt className="font-semibold">Required role</dt>
                  <dd>{role}</dd>
                </>
              )}
              {info.portal && (
                <>
                  <dt className="font-semibold">Portal</dt>
                  <dd>{info.portal}</dd>
                </>
              )}
            </dl>
          )}
          <p className="text-xs text-slate-500">Nothing was changed. Once your administrator grants the role, try again.</p>
        </div>
        <div className="flex justify-end border-t border-slate-200 px-5 py-3 dark:border-slate-700">
          <Button ref={okRef} variant="danger" onClick={() => setInfo(null)}>
            OK, understood
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Opens the popup once when rendered (a page the server refused to show). */
export function AccessDeniedOnLoad({ message, requiredRole = null }) {
  useEffect(() => {
    showAccessDenied({ message, requiredRole });
  }, [message, requiredRole]);
  return null;
}
