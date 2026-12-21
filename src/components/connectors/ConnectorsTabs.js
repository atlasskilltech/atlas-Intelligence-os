"use client";

import { useEffect, useState } from "react";
import Icon from "@/components/ui/Icon";

/**
 * The Plugins page's sections as tabs: one place per job, so each is easy to
 * find and configure. The open tab is kept in the URL hash (#plugins,
 * #super-memory, #automations, #email-log, #brains, #setup) so a link can open a section directly.
 * Other hashes (e.g. #settings/email) are left alone.
 *
 * tabs: [{ id, label, icon?, count?, hint, content }]
 */
export default function ConnectorsTabs({ tabs }) {
  const ids = tabs.map((t) => t.id);
  const [active, setActive] = useState(ids[0]);
  // A tab's content mounts the first time it is opened (brain checks are slow),
  // then stays mounted so switching back keeps its state.
  const [seen, setSeen] = useState(() => new Set([ids[0]]));
  const select = (id) => {
    setActive(id);
    setSeen((s) => (s.has(id) ? s : new Set(s).add(id)));
  };

  useEffect(() => {
    const fromHash = () => {
      const h = window.location.hash.replace(/^#/, "");
      if (ids.includes(h)) select(h);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tab ids are fixed per render of the page
  }, [ids.join("|")]);

  function open(id) {
    select(id);
    history.replaceState(null, "", `#${id}`);
  }

  function onKey(e) {
    const i = ids.indexOf(active);
    const next = e.key === "ArrowRight" ? (i + 1) % ids.length : e.key === "ArrowLeft" ? (i - 1 + ids.length) % ids.length : -1;
    if (next < 0) return;
    e.preventDefault();
    open(ids[next]);
    document.getElementById(`tab-${ids[next]}`)?.focus();
  }

  const current = tabs.find((t) => t.id === active) || tabs[0];
  return (
    <div>
      <div role="tablist" aria-label="Plugin sections" onKeyDown={onKey} className="-mx-1 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map((t) => {
          const on = t.id === current.id;
          return (
            <button
              key={t.id}
              id={`tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls={`panel-${t.id}`}
              tabIndex={on ? 0 : -1}
              onClick={() => open(t.id)}
              className={`-mb-px inline-flex shrink-0 rounded-t-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition-colors ${
                on ? "border-brand-600 font-medium text-ink" : "border-transparent text-slate-500 hover:text-ink"
              }`}
            >
              {t.icon}
              {t.label}
              {typeof t.count === "number" && (
                <span className={`rounded-full px-1.5 text-xs ${on ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-500"}`}>{t.count}</span>
              )}
            </button>
          );
        })}
      </div>
      {current.hint && (
        <p className="mt-3 flex items-start gap-2 text-sm text-slate-500">
          <Icon name="check" className="mt-0.5 size-4 shrink-0 text-brand-600" />
          <span>{current.hint}</span>
        </p>
      )}
      {tabs.map((t) => (
        <div key={t.id} id={`panel-${t.id}`} role="tabpanel" aria-labelledby={`tab-${t.id}`} hidden={t.id !== current.id} className="mt-4">
          {seen.has(t.id) && t.content}
        </div>
      ))}
    </div>
  );
}
