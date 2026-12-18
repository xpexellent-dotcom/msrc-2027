"use client";

import { Link } from "@/components/ui/link";
import { Container } from "@/components/ui/container";
import { ButtonLink } from "@/components/ui/button";
import { ReserveSeat } from "@/components/reserve-seat";
import { flushSync } from "react-dom";
import type { CSSProperties, ReactNode } from "react";
import type { Locale } from "@/lib/i18n";

export type NavigationLink = { href: string; label: string; children?: readonly { href: string; label: ReactNode }[] };

/** A disclosure navigation, not a modal: native Tab order stays intact. */
export function MobileNav({ id, label, links, locale, pathname, status, action, actionHref, animate, closing, onExited, onNavigate, reserveFocusReturn }: {
  id: string; label: string; links: readonly NavigationLink[]; locale: Locale;
  pathname: string; status: string; action: string; actionHref: string; animate: boolean; closing: boolean;
  onExited: () => void; onNavigate: () => void; reserveFocusReturn: () => HTMLElement | null;
}) {
  return <div id={id} className="mobile-menu" data-animate={animate} data-closing={closing}
    inert={closing} aria-hidden={closing || undefined} onTransitionEnd={(event) => {
      if (closing && event.target === event.currentTarget && event.propertyName === "opacity") onExited();
    }}><Container>
    <div className="mobile-menu-registration" style={{ "--menu-index": 0 } as CSSProperties}>
      {actionHref.endsWith("/sign-in")
        ? <ReserveSeat locale={locale} label={action} className="mobile-reserve-action"
            beforeOpen={() => flushSync(onNavigate)} focusReturn={reserveFocusReturn} />
        : <ButtonLink className="mobile-reserve-action" href={actionHref} variant="gold" onClick={onNavigate}>{action}</ButtonLink>}
      <p className="mobile-menu-status">{status}</p>
    </div>
    <nav aria-label={label}>{links.map((link, index) => <div className="mobile-nav-group" key={link.href}
      style={{ "--menu-index": index + 1 } as CSSProperties}><Link href={link.href}
      aria-current={pathname === link.href ? "page" : undefined} onClick={() => {
        onNavigate();
        if (pathname === link.href) document.getElementById("main-content")?.focus();
      }}>{link.label}</Link>
      {link.children ? <div className="mobile-nav-children">{link.children.map((child) => <Link key={child.href} href={child.href} aria-current={pathname === child.href ? "page" : undefined}
        onClick={onNavigate}>{child.label}</Link>)}</div> : null}
    </div>)}</nav>
  </Container></div>;
}
