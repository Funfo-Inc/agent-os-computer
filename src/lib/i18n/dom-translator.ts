import type { Locale } from "@/lib/i18n/locales";
import { dictionaryFor } from "@/lib/i18n/dictionary";

type RestoreEntry =
  | { type: "text"; node: Text; value: string }
  | { type: "attr"; element: Element; name: string; value: string | null };

const ATTRIBUTES = ["aria-label", "title", "placeholder"] as const;
const RESTORE_KEY = "__agentOsI18nOriginal";

type TextWithOriginal = Text & { [RESTORE_KEY]?: string };
type TextWithTranslated = Text & { __agentOsI18nTranslated?: string };
type ElementWithOriginal = Element & {
  [RESTORE_KEY]?: Partial<Record<(typeof ATTRIBUTES)[number], string>>;
};
type ElementWithTranslated = Element & {
  __agentOsI18nTranslated?: Partial<Record<(typeof ATTRIBUTES)[number], string>>;
};

let restoreEntries: RestoreEntry[] = [];
let observer: MutationObserver | null = null;
let currentLocale: Locale = "en";
let applying = false;

export function applyDomTranslations(root: ParentNode, locale: Locale) {
  currentLocale = locale;
  disconnectDomTranslator();
  restoreOriginals();

  if (locale === "en") return;

  translateTree(root, locale);
  if (typeof MutationObserver === "undefined") return;

  observer = new MutationObserver((mutations) => {
    if (applying || currentLocale === "en") return;
    applying = true;
    try {
      for (const mutation of mutations) {
        if (mutation.type === "childList") {
          for (const node of mutation.addedNodes) {
            translateNode(node, currentLocale);
          }
        } else if (
          mutation.type === "attributes" &&
          mutation.target instanceof Element
        ) {
          translateAttributes(mutation.target, currentLocale);
        } else if (mutation.type === "characterData") {
          const target = mutation.target as TextWithOriginal;
          delete target[RESTORE_KEY];
          delete (target as TextWithTranslated).__agentOsI18nTranslated;
          translateTextNode(target, currentLocale);
        }
      }
    } finally {
      applying = false;
    }
  });
  observer.observe(root, {
    attributes: true,
    attributeFilter: [...ATTRIBUTES],
    characterData: true,
    childList: true,
    subtree: true,
  });
}

export function disconnectDomTranslator() {
  observer?.disconnect();
  observer = null;
}

function translateTree(root: ParentNode, locale: Locale) {
  applying = true;
  try {
    if (root instanceof Element) {
      translateElement(root, locale);
    }
    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (node instanceof Element && shouldSkipElement(node)) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      },
    );
    let node = walker.nextNode();
    while (node) {
      translateNode(node, locale);
      node = walker.nextNode();
    }
  } finally {
    applying = false;
  }
}

function translateNode(node: Node, locale: Locale) {
  if (node instanceof Text) {
    translateTextNode(node, locale);
  } else if (node instanceof Element) {
    translateElement(node, locale);
  }
}

function translateElement(element: Element, locale: Locale) {
  if (shouldSkipElement(element)) return;
  translateAttributes(element, locale);
}

function translateAttributes(element: Element, locale: Locale) {
  const originals = ((element as ElementWithOriginal)[RESTORE_KEY] ??= {});
  const translatedValues = ((element as ElementWithTranslated).__agentOsI18nTranslated ??= {});
  for (const name of ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (!value) continue;
    if (translatedValues[name] && translatedValues[name] !== value) {
      delete originals[name];
      delete translatedValues[name];
    }
    const original = originals[name] ?? value;
    const translated = translateValue(original, locale);
    if (translated === original) continue;
    if (originals[name] === undefined) {
      originals[name] = original;
      restoreEntries.push({ type: "attr", element, name, value: original });
    }
    element.setAttribute(name, translated);
    translatedValues[name] = translated;
  }
}

function translateTextNode(node: Text, locale: Locale) {
  const originalNode = node as TextWithOriginal;
  const translatedNode = node as TextWithTranslated;
  if (
    originalNode[RESTORE_KEY] &&
    translatedNode.__agentOsI18nTranslated &&
    translatedNode.__agentOsI18nTranslated !== node.nodeValue
  ) {
    delete originalNode[RESTORE_KEY];
    delete translatedNode.__agentOsI18nTranslated;
  }
  const raw = originalNode[RESTORE_KEY] ?? node.nodeValue ?? "";
  if (!raw.trim()) return;
  const translated = translateValue(raw, locale);
  if (translated === raw) return;
  if (originalNode[RESTORE_KEY] === undefined) {
    originalNode[RESTORE_KEY] = raw;
    restoreEntries.push({ type: "text", node, value: raw });
  }
  node.nodeValue = translated;
  translatedNode.__agentOsI18nTranslated = translated;
}

function translateValue(value: string, locale: Locale): string {
  const dictionary = dictionaryFor(locale);
  const trimmed = value.trim();
  const translated = dictionary[trimmed];
  if (!translated) return value;
  const prefix = value.match(/^\s*/)?.[0] ?? "";
  const suffix = value.match(/\s*$/)?.[0] ?? "";
  return `${prefix}${translated}${suffix}`;
}

function restoreOriginals() {
  applying = true;
  try {
    for (const entry of restoreEntries) {
      if (entry.type === "text") {
        entry.node.nodeValue = entry.value;
        delete (entry.node as TextWithOriginal)[RESTORE_KEY];
        delete (entry.node as TextWithTranslated).__agentOsI18nTranslated;
      } else if (entry.value === null) {
        entry.element.removeAttribute(entry.name);
      } else {
        entry.element.setAttribute(entry.name, entry.value);
        delete (entry.element as ElementWithOriginal)[RESTORE_KEY]?.[
          entry.name as (typeof ATTRIBUTES)[number]
        ];
        delete (entry.element as ElementWithTranslated).__agentOsI18nTranslated?.[
          entry.name as (typeof ATTRIBUTES)[number]
        ];
      }
    }
    restoreEntries = [];
  } finally {
    applying = false;
  }
}

function shouldSkipElement(element: Element): boolean {
  const tagName = element.tagName.toLowerCase();
  return (
    tagName === "script" ||
    tagName === "style" ||
    tagName === "code" ||
    tagName === "pre" ||
    tagName === "textarea" ||
    element.closest("[data-i18n-skip]") !== null
  );
}
