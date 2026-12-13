"use client";

import * as React from "react";

import { dictionaryFor } from "@/lib/i18n/dictionary";
import { applyDomTranslations, disconnectDomTranslator } from "@/lib/i18n/dom-translator";
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from "@/lib/i18n/locales";

type InterpolationValue = string | number | null | undefined;

type LocaleContextValue = {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: string, values?: Record<string, InterpolationValue>) => string;
};

const LocaleContext = React.createContext<LocaleContextValue | null>(null);

export function LocaleProvider({
  initialLocale = DEFAULT_LOCALE,
  children,
}: {
  initialLocale?: Locale | string | null;
  children: React.ReactNode;
}) {
  const [locale, setLocaleState] = React.useState<Locale>(() =>
    normalizeLocale(initialLocale),
  );
  const mountedRef = React.useRef(false);

  const setLocale = React.useCallback((nextLocale: Locale) => {
    setLocaleState(normalizeLocale(nextLocale));
  }, []);

  React.useEffect(() => {
    document.documentElement.lang = locale;
    if (!mountedRef.current) {
      mountedRef.current = true;
      return () => disconnectDomTranslator();
    }
    const translate = () => applyDomTranslations(document.body, locale);
    const windowWithIdle = window as Window & {
      requestIdleCallback?: (callback: () => void) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    const idleHandle = windowWithIdle.requestIdleCallback?.(translate);
    const timeoutHandle =
      idleHandle === undefined ? window.setTimeout(translate, 1) : undefined;
    return () => {
      if (idleHandle !== undefined) {
        windowWithIdle.cancelIdleCallback?.(idleHandle);
      }
      if (timeoutHandle !== undefined) {
        window.clearTimeout(timeoutHandle);
      }
      disconnectDomTranslator();
    };
  }, [locale]);

  const t = React.useCallback(
    (key: string, values?: Record<string, InterpolationValue>) => {
      const template = dictionaryFor(locale)[key] ?? key;
      if (!values) return template;
      return template.replace(/\{(\w+)\}/g, (match, token) => {
        const value = values[token];
        return value === null || value === undefined ? match : String(value);
      });
    },
    [locale],
  );

  const value = React.useMemo(
    () => ({ locale, setLocale, t }),
    [locale, setLocale, t],
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  const context = React.useContext(LocaleContext);
  if (!context) {
    throw new Error("useLocale must be used inside LocaleProvider.");
  }
  return context;
}

export function useT() {
  return useLocale().t;
}
