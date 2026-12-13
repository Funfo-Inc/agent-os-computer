"use client";

import * as React from "react";
import { Check, ChevronDown, Globe, Menu, X } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { PRODUCT_NAME } from "@/lib/branding";
import { LOCALE_LABELS, SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/locales";
import { cn } from "@/lib/utils";

import { INVITE_HREF, SIGN_IN_HREF } from "./bits";
import { useLandingLocale } from "./locale";
import styles from "./nav.module.css";

/** Section links, in page order; the spy lights the last one whose section has scrolled past the bar. */
const LINKS: { href: string; en: string }[] = [
  { href: "#features", en: "Product" },
  { href: "#projects", en: "Projects" },
  { href: "#control", en: "Security" },
  { href: "#pricing", en: "Pricing" },
  { href: "#company", en: "Company info" },
];

/** Short labels for the bar when the full names would crowd it (Japanese runs widest). */
const SHORT_LOCALE_LABELS: Record<Locale, string> = { en: "EN", ja: "JA", "zh-CN": "中文" };

/**
 * The public file viewer's glass treatment, adapted for landing navigation:
 * an inset bar with the generated mark, pill controls and a matching phone menu.
 * The bar keeps its height while scrolling, so the page does not shift under it.
 */
export function LandingNav({ signedIn }: { signedIn: boolean }) {
  const { t } = useLandingLocale();
  const [stuck, setStuck] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);

  React.useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={cn(styles.header, "sticky top-0 z-40 px-2 py-2 sm:px-4 sm:py-3")}
      data-scrolled={stuck || undefined}
    >
      <div className={cn(styles.bar, "mx-auto flex min-h-16 max-w-[1200px] items-center gap-2 px-3 py-2 sm:min-h-[68px] sm:gap-4 sm:px-5")}>
        <a
          href="#top"
          aria-label={PRODUCT_NAME}
          className="flex min-h-11 shrink-0 items-center gap-2.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4"
        >
          <HeaderBrand />
        </a>
        <div aria-hidden className="hidden h-8 w-px shrink-0 bg-foreground/10 lg:block" />

        <SectionLinks />

        <div className="ml-auto flex shrink-0 items-center gap-2">
          <LanguageMenu />
          {!signedIn && (
            <a
              href={SIGN_IN_HREF}
              className={cn(
                buttonVariants({ variant: "ghost", size: "sm" }),
                "hidden h-11 rounded-full px-3.5 text-[13.5px] md:inline-flex",
              )}
            >
              {t("Sign in")}
            </a>
          )}
          <a
            href={signedIn ? "/app" : INVITE_HREF}
            className={cn(
              buttonVariants({ size: "sm" }),
              "hidden h-11 rounded-full px-4 text-[13.5px] font-semibold sm:inline-flex",
            )}
          >
            {signedIn ? t("Open agent computer") : t("Request an invite")}
          </a>
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger
              render={<Button variant="outline" size="icon" className={cn(styles.control, "size-11 rounded-full lg:hidden")} aria-label={t("Menu")} />}
            >
              <Menu className="size-[18px]" />
            </SheetTrigger>
            <SheetContent side="top" showCloseButton={false} className={cn(styles.menu, "mx-2 mt-2 max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-3xl border p-5 sm:mx-4 sm:mt-3 lg:hidden")}>
              <SheetTitle className="sr-only">{t("Menu")}</SheetTitle>
              <div>
                <div className="flex h-11 items-center">
                  <span className="flex items-center gap-2.5">
                    <HeaderBrand />
                  </span>
                  <Button
                    variant="outline"
                    size="icon"
                    className={cn(styles.control, "ml-auto size-11 rounded-full")}
                    aria-label={t("Close")}
                    onClick={() => setMenuOpen(false)}
                  >
                    <X className="size-[18px]" />
                  </Button>
                </div>
                <nav aria-label={t("Product")} className="mt-5 flex flex-col gap-1">
                  {LINKS.map((link) => (
                    <a
                      key={link.href}
                      href={link.href}
                      onClick={() => setMenuOpen(false)}
                      className="flex min-h-12 items-center rounded-xl px-3 text-base font-medium transition-colors outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {t(link.en)}
                    </a>
                  ))}
                </nav>
                <div className="mt-4 grid gap-2">
                  <a
                    href={signedIn ? "/app" : INVITE_HREF}
                    onClick={() => setMenuOpen(false)}
                    className={cn(buttonVariants({ size: "lg" }), "h-11 rounded-full font-semibold")}
                  >
                    {signedIn ? t("Open agent computer") : t("Request an invite")}
                  </a>
                  {!signedIn && (
                    <a
                      href={SIGN_IN_HREF}
                      className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 rounded-full")}
                    >
                      {t("Sign in")}
                    </a>
                  )}
                </div>
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}

/** The same static, generated mark used on the public file and sign-in pages. */
function HeaderBrand() {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- reuse the public header's SVG at its native display size */}
      <img src="/images/agent-os-mark.svg" alt="" width={36} height={36} className="size-9 shrink-0" />
      <span className="text-[15px] font-semibold tracking-tight whitespace-nowrap sm:text-[17px]">{PRODUCT_NAME}</span>
    </>
  );
}

/**
 * The desktop links with the sliding pill. Nothing is lit on the hero, so the
 * pill hides there; link widths change with the language, so it re-measures
 * when the bar resizes and on every locale switch.
 */
function SectionLinks() {
  const { t, locale } = useLandingLocale();
  const listRef = React.useRef<HTMLElement>(null);
  const [active, setActive] = React.useState<string | null>(null);
  const [hovered, setHovered] = React.useState<string | null>(null);
  const [pill, setPill] = React.useState<{ x: number; w: number } | null>(null);

  React.useEffect(() => {
    const spy = () => {
      const y = window.scrollY + 140;
      let current: string | null = null;
      for (const link of LINKS) {
        const target = document.getElementById(link.href.slice(1));
        if (target && target.offsetTop <= y) current = link.href;
      }
      // The footer is too short to ever reach the bar, so the page's end lights the last link.
      const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 8;
      setActive(atEnd ? LINKS[LINKS.length - 1].href : current);
    };
    spy();
    window.addEventListener("scroll", spy, { passive: true });
    window.addEventListener("resize", spy);
    return () => {
      window.removeEventListener("scroll", spy);
      window.removeEventListener("resize", spy);
    };
  }, []);

  const shown = hovered ?? active;
  React.useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      const el = shown ? list.querySelector<HTMLElement>(`a[href="${shown}"]`) : null;
      setPill(el ? { x: el.offsetLeft, w: el.offsetWidth } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [shown, locale]);

  return (
    <nav
      ref={listRef}
      aria-label={t("Product")}
      className="relative hidden items-center gap-0.5 lg:flex"
      onMouseLeave={() => setHovered(null)}
    >
      <span
        aria-hidden
        className={cn("lp-pill absolute top-0 left-0 h-full rounded-full border border-foreground/5 bg-background/80 shadow-sm", pill ? "opacity-100" : "opacity-0")}
        style={{ transform: `translateX(${pill?.x ?? 0}px)`, width: pill?.w ?? 0 }}
      />
      {LINKS.map((link) => (
        <a
          key={link.href}
          href={link.href}
          onMouseEnter={() => setHovered(link.href)}
          onFocus={() => setHovered(link.href)}
          onBlur={() => setHovered(null)}
          aria-current={active === link.href ? "location" : undefined}
          className={cn(
            "relative z-1 flex min-h-11 items-center rounded-full px-3 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            active === link.href ? "text-foreground" : "text-foreground/60 hover:text-foreground",
          )}
        >
          {t(link.en)}
        </a>
      ))}
    </nav>
  );
}

/**
 * A dropdown, not a row: a globe, the current language and a chevron. The menu
 * lists the three names in their own language (never translated), the current
 * one checked. Below `xl` the label shortens to EN / JA / 中文.
 */
function LanguageMenu() {
  const { locale, setLocale, t } = useLandingLocale();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className={cn(styles.control, "h-11 gap-1.5 rounded-full pr-2.5 pl-3 text-[13px] font-semibold")}
            aria-label={t("Language")}
          />
        }
      >
        <Globe className="size-3.5 text-muted-foreground" />
        <span className="hidden xl:inline">{LOCALE_LABELS[locale]}</span>
        <span className="xl:hidden">{SHORT_LOCALE_LABELS[locale]}</span>
        <ChevronDown className="size-3 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44 rounded-xl p-1.5">
        {SUPPORTED_LOCALES.map((option) => (
          <DropdownMenuItem
            key={option}
            onClick={() => setLocale(option)}
            aria-current={option === locale ? "true" : undefined}
            className={cn("justify-between gap-4 rounded-lg", option === locale && "font-semibold")}
          >
            {LOCALE_LABELS[option]}
            <Check
              className={cn("size-3.5 text-emerald-600", option === locale ? "opacity-100" : "opacity-0")}
              aria-hidden
            />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
