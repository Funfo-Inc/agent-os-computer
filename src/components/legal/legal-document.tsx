import Image from "next/image";
import * as React from "react";

import { PRODUCT_NAME } from "@/lib/branding";
import { LOCALE_LABELS, SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/locales";
import { cn } from "@/lib/utils";

import { LEGAL_FONT_VARIABLES } from "./fonts";
import { LEGAL_CHROME, LEGAL_PATHS, type LegalBlock, type LegalDocumentKind } from "./legal-copy";
import { LEGAL_DOCUMENTS, legalHref, legalSlots } from "./legal-documents";
import { tokenizeLegalInline } from "./legal-inline";
import styles from "./legal.module.css";

const LINK = "font-medium text-foreground underline underline-offset-2 transition-colors hover:text-foreground/70";

/**
 * One legal document (/privacy or /terms) in one language, rendered on the
 * server: no script is needed to read it, so crawlers and reviewers see the
 * full text on first load. Switching language is a plain link to `?lang=`.
 */
export function LegalDocumentPage({ kind, locale }: { kind: LegalDocumentKind; locale: Locale }) {
  const doc = LEGAL_DOCUMENTS[kind][locale];
  const chrome = LEGAL_CHROME[locale];
  const slots = legalSlots(locale);
  const inline = (text: string) => renderInline(text, locale, slots);

  return (
    <div
      lang={locale}
      data-locale={locale}
      className={cn(styles.root, LEGAL_FONT_VARIABLES, "flex min-h-screen flex-col bg-background text-foreground")}
    >
      <header className="border-b border-border">
        <div className={cn(styles.wrap, "flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4")}>
          <a
            href={`/?lang=${locale}`}
            aria-label={chrome.home}
            className="inline-flex items-center gap-2 text-[16px] font-bold tracking-tight"
          >
            <Image src="/images/agent-os-mark.svg" alt="" width={26} height={26} className="size-[26px] shrink-0" />
            {PRODUCT_NAME}
          </a>
          <nav aria-label={chrome.language} className="flex flex-wrap gap-x-4 gap-y-1 text-[13.5px]">
            {SUPPORTED_LOCALES.map((option) => (
              <a
                key={option}
                href={legalHref(kind, option)}
                hrefLang={option}
                lang={option}
                aria-current={option === locale ? "page" : undefined}
                className={cn(
                  "transition-colors hover:text-foreground",
                  option === locale ? "font-semibold text-foreground" : "text-muted-foreground",
                )}
              >
                {LOCALE_LABELS[option]}
              </a>
            ))}
          </nav>
        </div>
      </header>

      <main className={cn(styles.wrap, styles.prose, "flex-1 pt-10 pb-16")}>
        <h1 className="text-[28px] leading-tight font-bold tracking-tight sm:text-[32px]">{doc.title}</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{doc.description}</p>
        <p className="mt-2 text-[13.5px] text-muted-foreground">{inline(chrome.effective)}</p>

        <nav aria-labelledby="legal-contents" className="mt-8 rounded-xl border border-border bg-muted/30 px-5 py-4">
          <h2 id="legal-contents" className="text-xs font-semibold tracking-[0.07em] text-muted-foreground uppercase">
            {chrome.contents}
          </h2>
          <ol className="mt-3 grid gap-1.5 text-[14px] sm:grid-cols-2 sm:gap-x-6">
            {doc.sections.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`} className="text-foreground/75 transition-colors hover:text-foreground">
                  {section.heading}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        {doc.sections.map((section) => (
          <section key={section.id} id={section.id} aria-labelledby={`${section.id}-heading`} className={cn(styles.section, "mt-10")}>
            <h2 id={`${section.id}-heading`} className="text-[19px] font-semibold tracking-tight">
              <a href={`#${section.id}`} className="hover:underline hover:underline-offset-4">{section.heading}</a>
            </h2>
            <div className="mt-3 grid gap-3 text-[15px] leading-[1.75] text-foreground/85">
              {section.blocks.map((block, index) => (
                <LegalBlockView key={index} block={block} locale={locale} originalLabel={chrome.originalEnglish} inline={inline} />
              ))}
            </div>
          </section>
        ))}
      </main>

      <footer className="border-t border-border">
        <div className={cn(styles.wrap, "flex flex-wrap items-center gap-x-5 gap-y-2 py-6 text-[13px] text-muted-foreground")}>
          <span>{chrome.copyright}</span>
          {(Object.keys(LEGAL_PATHS) as LegalDocumentKind[]).map((other) => (
            <a
              key={other}
              href={legalHref(other, locale)}
              aria-current={other === kind ? "page" : undefined}
              className={cn("transition-colors hover:text-foreground", other === kind && "text-foreground")}
            >
              {chrome.documentTitle[other]}
            </a>
          ))}
        </div>
      </footer>
    </div>
  );
}

function LegalBlockView({
  block,
  locale,
  originalLabel,
  inline,
}: {
  block: LegalBlock;
  locale: Locale;
  originalLabel: string;
  inline: (text: string) => React.ReactNode;
}) {
  switch (block.kind) {
    case "p":
      return <p>{inline(block.text)}</p>;
    case "ul":
      return (
        <ul className="grid list-disc gap-2 pl-5 marker:text-muted-foreground">
          {block.items.map((item, index) => (
            <li key={index} className="pl-1">{inline(item)}</li>
          ))}
        </ul>
      );
    case "quote": {
      const quotedOriginal = block.lang !== undefined && block.lang !== locale;
      return (
        <blockquote lang={block.lang} className="border-l-2 border-foreground/25 bg-muted/30 py-2.5 pr-4 pl-4 text-foreground">
          {quotedOriginal ? (
            <span lang={locale} className="mb-1 block text-xs font-semibold tracking-[0.05em] text-muted-foreground uppercase">
              {originalLabel}
            </span>
          ) : null}
          {inline(block.text)}
        </blockquote>
      );
    }
  }
}

/** Inline links, bold lead-ins and fact slots; internal page links keep the reader's language. */
function renderInline(text: string, locale: Locale, slots: Record<string, string>): React.ReactNode {
  return tokenizeLegalInline(text).map((token, index) => {
    switch (token.kind) {
      case "text":
        return <React.Fragment key={index}>{token.text}</React.Fragment>;
      case "bold":
        return <strong key={index} className="font-semibold text-foreground">{token.text}</strong>;
      case "slot": {
        const value = slots[token.name] ?? `{${token.name}}`;
        if (token.name === "email" && value.includes("@")) {
          return <a key={index} href={`mailto:${value}`} className={LINK}>{value}</a>;
        }
        return <React.Fragment key={index}>{value}</React.Fragment>;
      }
      case "link": {
        const href = token.href === "/privacy" || token.href === "/terms" ? `${token.href}?lang=${locale}` : token.href;
        return <a key={index} href={href} className={LINK}>{token.label}</a>;
      }
    }
  });
}
