"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import Icon from "@/components/ui/Icon";
import { cn } from "@/components/ui/cn";
import { HomeModeToggle, useHomeMode } from "./HomeMode";
import { openSearch } from "./SearchDialog";
import SidebarHistory from "./SidebarHistory";
import UserMenu from "./UserMenu";
import { NEW_HREF, PRIMARY_NAV, SECONDARY_NAV, activeHref } from "./navigation";

// The ATLAS IntelligenceOS brand files (public/brand/). Use these everywhere.
export const BRAND = {
  onDark: "/brand/logo-on-dark.webp", // white text — navy sidebar, dark mode, coloured headers
  onLight: "/brand/logo-on-light.webp", // navy text — light backgrounds
  mark: "/brand/mark.png", // the cube alone — avatars, small spaces
};

/**
 * ATLAS IntelligenceOS logo. `onDark` = always the white-text logo (navy sidebar);
 * otherwise it follows the theme: navy text in light mode, white text in dark mode.
 * The logo shrinks to fit a narrow container instead of overflowing it.
 */
export function Logo({ onDark = true, className = "h-7" }) {
  const img = "w-auto max-w-full object-contain object-left";
  return (
    <Link href="/" aria-label="ATLAS IntelligenceOS — Home" className="flex min-w-0 items-center">
      {/* eslint-disable-next-line @next/next/no-img-element -- static image, no optimisation needed */}
      <img src={BRAND.onDark} alt="ATLAS IntelligenceOS" className={cn(img, className, !onDark && "hidden dark:block")} />
      {!onDark && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={BRAND.onLight} alt="ATLAS IntelligenceOS" className={cn(img, "dark:hidden", className)} />
      )}
    </Link>
  );
}

function NavLink({ item, active, onNavigate, compact = false }) {
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      aria-label={compact ? item.label : undefined}
      title={compact ? item.label : undefined}
      className={cn(
        "flex items-center gap-2.5 rounded-lg py-2 text-[13px] font-medium transition-colors",
        compact ? "justify-center px-2" : "px-3",
        // CRM: active = emerald fill + navy text; idle = white/65, hover white/8
        active ? "bg-brand-500 font-semibold text-navy-800" : "text-white/65 hover:bg-white/8 hover:text-white",
      )}
    >
      <Icon name={item.icon} className={cn("size-[18px] shrink-0", active ? "opacity-100" : "opacity-80")} />
      {!compact && <span className="truncate">{item.label}</span>}
    </Link>
  );
}

/** The button that collapses the sidebar to an icon rail, or expands it back. */
function CollapseButton({ compact, onToggle }) {
  if (!onToggle) return null;
  const label = compact ? "Expand sidebar" : "Collapse sidebar";
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      aria-expanded={!compact}
      title={`${label} (Ctrl+B)`}
      className="grid size-8 shrink-0 place-items-center rounded-lg text-white/60 transition-colors hover:bg-white/8 hover:text-white"
    >
      <Icon name="panel" className="size-[18px]" />
    </button>
  );
}

/**
 * Dark navy sidebar in the style of ChatGPT / Claude, coloured like the ATLAS CRM.
 * The logo has the top row to itself; the Chat / Agent switch sits beside New; the desktop sidebar is
 * resized by dragging its edge. `compact` = collapsed to an icon rail (desktop);
 * `onToggle` collapses / expands it. `onNavigate` closes the mobile drawer.
 */
export default function Sidebar({ aiConfigured, recentAgents = [], user = null, onNavigate, compact = false, onToggle = null }) {
  const pathname = usePathname();
  const current = activeHref(pathname);
  const { startNewChat } = useHomeMode();

  return (
    <nav aria-label="Main" className="flex h-full flex-col bg-navy-800 text-white">
      {compact ? (
        <div className="flex h-14 shrink-0 items-center justify-center border-b border-white/10">
          <CollapseButton compact onToggle={onToggle} />
        </div>
      ) : (
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/10 px-3">
          <Logo className="h-8" />
          <CollapseButton onToggle={onToggle} />
        </div>
      )}

      <div className={cn("flex items-center gap-2 pt-3", compact ? "px-2" : "px-3")}>
        <Link
          href={NEW_HREF}
          onClick={() => {
            startNewChat();
            onNavigate?.();
          }}
          aria-label={compact ? "New" : undefined}
          title={compact ? "New chat or agent" : undefined}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2.5 rounded-lg border py-2 text-[13px] font-semibold transition-colors",
            compact ? "justify-center px-2" : "px-3",
            current === NEW_HREF || current === "/agents/new"
              ? "border-brand-500 bg-brand-500 text-navy-800"
              : "border-white/15 text-white hover:border-brand-500/60 hover:bg-white/5",
          )}
        >
          <Icon name="plus" className="size-[18px]" />
          {!compact && "New"}
        </Link>
        {!compact && <HomeModeToggle onNavigate={onNavigate} />}
      </div>

      <div className={cn("flex-1 overflow-y-auto py-3 [scrollbar-color:rgba(255,255,255,.25)_transparent] [scrollbar-width:thin]", compact ? "px-2" : "px-3")}>
        <ul className="space-y-px">
          <li>
            <button
              type="button"
              onClick={() => {
                onNavigate?.();
                openSearch();
              }}
              aria-label={compact ? "Search" : undefined}
              title={compact ? "Search (Ctrl K)" : undefined}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-lg py-2 text-left text-[13px] font-medium text-white/65 transition-colors hover:bg-white/8 hover:text-white",
                compact ? "justify-center px-2" : "px-3",
              )}
            >
              <Icon name="search" className="size-[18px] shrink-0 opacity-80" />
              {!compact && (
                <>
                  <span className="flex-1 truncate">Search</span>
                  <kbd className="hidden rounded border border-white/15 px-1 font-sans text-[10px] text-white/40 lg:inline">Ctrl K</kbd>
                </>
              )}
            </button>
          </li>
          {PRIMARY_NAV.filter((item) => !item.adminOnly || user?.role === "admin").map((item) => (
            <li key={item.href}>
              <NavLink item={item} active={item.href === current} onNavigate={onNavigate} compact={compact} />
            </li>
          ))}
        </ul>

        {!compact && <SidebarHistory recentAgents={recentAgents} onNavigate={onNavigate} />}
      </div>

      <div className={cn("border-t border-white/10 pb-3", compact ? "px-2" : "px-3")}>
        {SECONDARY_NAV.length > 0 && (
          <ul className="space-y-px pt-3">
            {SECONDARY_NAV.filter((item) => !item.adminOnly || user?.role === "admin").map((item) => (
              <li key={item.href}>
                <NavLink item={item} active={item.href === current} onNavigate={onNavigate} compact={compact} />
              </li>
            ))}
          </ul>
        )}
        <UserMenu user={user} aiConfigured={aiConfigured} onNavigate={onNavigate} compact={compact} />
      </div>
    </nav>
  );
}
