"use client";

import * as React from "react";
import { ArrowRight, Check, ChevronDown, Loader2, Package } from "lucide-react";
import { useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { formatProductCny, productOfferTotals, rankProductOffers, type ProductCnyExchangeRate, type ProductOffer, type ProductsVisual } from "@/lib/chat/visual-artifact";

const COLLAPSED_ALTERNATIVES = 4;
const EDITORIAL: React.CSSProperties = { fontFamily: '"Noto Serif SC", "Songti SC", "Yu Mincho", Georgia, serif' };
const yen = (value: number) => `JPY ¥${value.toLocaleString("ja-JP")}`;
const pt = (value: number) => value.toLocaleString("ja-JP");

export type ProductSelection = { index: number; pending: boolean } | null;

/** An editorial shortlist. Selection starts a chat turn, never a merchant checkout. */
export function VisualProducts({ visual, expanded = false, onSelectOffer, selection = null, selectionError = false }: {
  visual: ProductsVisual;
  expanded?: boolean;
  onSelectOffer?: (index: number) => void;
  selection?: ProductSelection;
  selectionError?: boolean;
}) {
  const t = useT();
  const { locale } = useLocale();
  const order = React.useMemo(() => rankProductOffers(visual), [visual]);
  const pickedIndex = visual.pick ?? order[0];
  const alternatives = order.filter((index) => index !== pickedIndex);
  const picked = visual.offers[pickedIndex];
  const checkedAt = React.useMemo(() => new Intl.DateTimeFormat(locale, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo",
  }).format(new Date(visual.checkedAt)), [locale, visual.checkedAt]);
  const actionProps = { onSelectOffer, selection };
  const alternative = (index: number, number: number) => <article key={index} className="grid min-w-0 grid-cols-[96px_minmax(0,1fr)] items-start gap-4 @min-[400px]:grid-cols-[120px_minmax(0,1fr)] @min-[560px]:block">
    <ProductPhoto offer={visual.offers[index]} number={number + 2} />
    <div className="min-w-0 @min-[560px]:pt-4">
      <OfferHeading offer={visual.offers[index]} />
      {visual.offers[index].note && <p className="mt-3 text-[12px] leading-6 text-muted-foreground">{visual.offers[index].note}</p>}
      <OfferPrice offer={visual.offers[index]} exchangeRate={visual.cnyExchangeRate} />
      <SelectOffer index={index} {...actionProps} />
      <PriceDetails offer={visual.offers[index]} exchangeRate={visual.cnyExchangeRate} />
    </div>
  </article>;

  return (
    <div className={cn("@container min-w-0", expanded && "mx-auto max-w-4xl p-4 @min-[560px]:p-8")}>
      <div className="px-1 py-3 @min-[560px]:py-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-foreground/70 pb-3 text-[10px] tracking-[0.16em]">
          <span className="font-semibold">{t("The Japan edit")}</span>
          <span className="text-muted-foreground">{t("{count} finds · JPY / CNY", { count: visual.offers.length })}</span>
        </div>
        <header className="py-4 @min-[560px]:py-8">
          <h3 className="max-w-2xl break-words text-[26px] leading-[1.3] tracking-tight @min-[560px]:text-[40px]" style={EDITORIAL}>{visual.title}</h3>
          <p className="mt-2 text-[12px] leading-6 text-muted-foreground">{t("You choose. I'll take care of the purchase.")}</p>
          {!!visual.assumptions.length && <p className="mt-2 break-words text-[12px] leading-6 text-muted-foreground">{visual.assumptions.join(" · ")}</p>}
        </header>

        <article className="grid items-start gap-4 @min-[560px]:grid-cols-[1.12fr_1fr] @min-[560px]:gap-7">
          <div>
            <ProductPhoto offer={picked} number={1} featured />
            <p className="mt-2.5 hidden items-start justify-between gap-3 text-[11px] leading-5 text-muted-foreground @min-[560px]:flex"><span>{picked.shop ?? picked.site}</span><span className="shrink-0">{t("The selected piece")}</span></p>
          </div>
          <div className="min-w-0">
            <p className="mb-2 text-[11px] font-semibold tracking-[0.16em]">{t("Our first pick")}</p>
            <OfferHeading offer={picked} featured />
            <OfferPrice offer={picked} exchangeRate={visual.cnyExchangeRate} featured />
            <SelectOffer index={pickedIndex} featured {...actionProps} />
            <p className="mt-2 text-[12px] leading-6 text-muted-foreground">{t("I'll check the final total with you before ordering.")}</p>
            {visual.description && <p className="mt-3 break-words text-[13px] leading-6 text-foreground/80">{visual.description}</p>}
            {picked.note && <p className="mt-3 text-[12px] leading-6 text-muted-foreground">{picked.note}</p>}
            <PriceDetails offer={picked} exchangeRate={visual.cnyExchangeRate} />
          </div>
        </article>

        {selectionError && <p role="alert" className="mt-4 text-[12px] text-destructive">{t("Could not start this request. Please try again.")}</p>}
        {!onSelectOffer && <p className="mt-4 text-[12px] leading-6 text-muted-foreground">{t("Choose an item in the live conversation to have the agent buy it for you.")}</p>}

        {alternatives.length > 0 && <section className="mt-8 border-t border-foreground/70 pt-5 @min-[560px]:mt-10">
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="text-2xl tracking-tight" style={EDITORIAL}>{t("Also worth a look")}</h4>
            <span className="text-[12px] text-muted-foreground">{t("Ordered by price after points")}</span>
          </div>
          <div className="grid grid-cols-1 gap-7 @min-[560px]:grid-cols-2">{alternatives.slice(0, COLLAPSED_ALTERNATIVES).map(alternative)}</div>
          {alternatives.length > COLLAPSED_ALTERNATIVES && <details open={expanded || undefined} className="group/more mt-5 border-t">
            <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-center gap-2 text-[12px] text-muted-foreground [&::-webkit-details-marker]:hidden">{t("More offers ({count})", { count: alternatives.length - COLLAPSED_ALTERNATIVES })}<ChevronDown className="size-3 group-open/more:rotate-180" /></summary>
            <div className="mt-4 grid grid-cols-1 gap-7 @min-[560px]:grid-cols-2">{alternatives.slice(COLLAPSED_ALTERNATIVES).map((index, place) => alternative(index, place + COLLAPSED_ALTERNATIVES))}</div>
          </details>}
        </section>}

        <footer className="mt-8 border-t border-foreground/70 pt-4 @min-[560px]:mt-10">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <p>{t("I check the offer. You confirm. I place the order.")}</p>
            <span className="text-[10px] text-muted-foreground">{checkedAt} JST</span>
          </div>
          {visual.cnyExchangeRate && <p className="mt-3 break-words text-[12px] leading-6 text-muted-foreground">
            {t("Reference rate: 100 JPY = {amount} CNY", { amount: (100 * visual.cnyExchangeRate.cnyPerJpy).toLocaleString(locale, { maximumFractionDigits: 6 }) })}
            {" · "}{visual.cnyExchangeRate.source}{" · "}{new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Tokyo" }).format(new Date(visual.cnyExchangeRate.asOf))}
          </p>}
          <p className="mt-2 text-[12px] leading-6 text-muted-foreground">{t("CNY amounts are estimates. The final charge depends on the payment provider's rate and fees.")} {t("Unknown shipping is extra in both currencies.")}</p>
          <p className="mt-2 text-[12px] leading-6 text-muted-foreground">{t("1 point counted as ¥1. Points arrive after the purchase.")}</p>
        </footer>
      </div>
    </div>
  );
}

function OfferHeading({ offer, featured = false }: { offer: ProductOffer; featured?: boolean }) {
  return <>
    <p className="text-[12px] leading-5 text-muted-foreground">{offer.site}{offer.condition && ` / ${offer.condition}`}</p>
    <h4 className={cn("mt-1 text-balance break-words text-lg leading-[1.35] tracking-tight @min-[560px]:text-2xl", featured && "text-2xl @min-[560px]:text-[32px]")} style={EDITORIAL}>{offer.name}</h4>
    {!!offer.details.length && <p className="mt-2 text-[12px] leading-6 text-muted-foreground">{offer.details.join(" · ")}</p>}
  </>;
}

function OfferPrice({ offer, exchangeRate, featured = false }: { offer: ProductOffer; exchangeRate?: ProductCnyExchangeRate; featured?: boolean }) {
  const t = useT();
  const totals = productOfferTotals(offer);
  return <div className="my-3 tabular-nums">
    <p className="text-[12px] text-muted-foreground">{t("Payment total")}{!totals.shippingKnown && ` ${t("+ shipping")}`}</p>
    <p className={cn("mt-1 text-xl leading-tight tracking-tight", featured && "text-[32px]")}><span className="text-[12px] tracking-normal">JPY </span>¥{pt(totals.pay)}</p>
    <p className={cn("mt-1 text-[14px] leading-6", featured && "text-[18px]")}>{exchangeRate ? `≈ ${formatProductCny(totals.pay, exchangeRate)}${!totals.shippingKnown ? ` ${t("+ shipping")}` : ""}` : t("CNY estimate awaiting a verified rate")}</p>
    {totals.points > 0 && <div className="mt-2 text-[12px] leading-6 text-muted-foreground">
      <p>{t("After points")} {yen(totals.effective)}{!totals.shippingKnown && ` ${t("+ shipping")}`}</p>
      {exchangeRate && <p>≈ {formatProductCny(totals.effective, exchangeRate)}{!totals.shippingKnown && ` ${t("+ shipping")}`}</p>}
      <p>{t("{points} pt back", { points: pt(totals.points) })}</p>
    </div>}
    {offer.shipping === 0 && <p className="mt-1 text-[12px] text-muted-foreground">{t("Free shipping")}</p>}
  </div>;
}

function SelectOffer({ index, featured = false, onSelectOffer, selection }: {
  index: number; featured?: boolean; onSelectOffer?: (index: number) => void; selection: ProductSelection;
}) {
  const t = useT();
  const selected = selection?.index === index;
  const pending = selected && selection.pending;
  return <button type="button" onClick={() => onSelectOffer?.(index)} disabled={!onSelectOffer || !!selection?.pending || selected}
    className={cn("flex min-h-[48px] w-full items-center justify-between gap-2 border-y border-foreground/70 py-2 text-left text-[14px] font-medium transition-opacity hover:opacity-70 disabled:cursor-default disabled:opacity-55 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring", featured && "border-0 bg-foreground px-4 text-background")}>
    <span>{selected ? t("Selected — continue in chat") : t("Buy this for me")}</span>
    {pending ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : selected ? <Check className="size-3.5 shrink-0" /> : <ArrowRight className="size-3.5 shrink-0" />}
  </button>;
}

function ProductPhoto({ offer, number, featured = false }: { offer: ProductOffer; number: number; featured?: boolean }) {
  const t = useT();
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => setFailed(false), [offer.imageUrl]);
  return <figure className={cn("relative flex aspect-square items-center justify-center overflow-hidden bg-muted/35 @min-[560px]:aspect-[1.12]", featured && "aspect-[1.7] @min-[560px]:aspect-[0.87]")}>
    <span aria-hidden className="absolute left-2 top-2 z-10 text-lg italic leading-none text-foreground/50 @min-[560px]:left-4 @min-[560px]:top-3 @min-[560px]:text-[26px]" style={EDITORIAL}>{String(number).padStart(2, "0")}</span>
    {offer.imageUrl && !failed ? (
      // Keep the listing's actual image intact; never generate a substitute product photo.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={offer.imageUrl} alt={offer.name} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={cn("absolute inset-0 size-full object-contain p-2 @min-[560px]:p-6", featured && "p-4 @min-[560px]:p-7")} />
    ) : <span role="img" aria-label={t("Product photo unavailable")}><Package className="size-9 text-muted-foreground" /></span>}
  </figure>;
}

function PriceDetails({ offer, exchangeRate }: { offer: ProductOffer; exchangeRate?: ProductCnyExchangeRate }) {
  const t = useT();
  const totals = productOfferTotals(offer);
  const converted = (amount: number) => exchangeRate ? `≈ ${formatProductCny(amount, exchangeRate)}` : undefined;
  return <details className="group/breakdown mt-2">
    <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 text-[12px] text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">{t("Price breakdown")}<ChevronDown className="size-3 group-open/breakdown:rotate-180" /></summary>
    <div className="border-y py-3 text-[12px] leading-6 tabular-nums">
      <Line label={t("Price")} value={yen(offer.price)} converted={converted(offer.price)} />
      <Line label={t("Shipping")} value={offer.shipping === undefined ? t("Not stated") : offer.shipping === 0 ? t("Free") : yen(offer.shipping)} converted={offer.shipping ? converted(offer.shipping) : undefined} />
      {(offer.discount ?? 0) > 0 && <Line label={offer.discountLabel ?? t("Discount")} value={`−${yen(offer.discount ?? 0)}`} converted={converted(-(offer.discount ?? 0))} />}
      <Line label={t("Payment total")} value={`${yen(totals.pay)}${!totals.shippingKnown ? ` ${t("+ shipping")}` : ""}`} converted={converted(totals.pay)} strong />
      {offer.points.length > 0 && <div className="my-2 border-t" />}
      {offer.points.map((line, index) => <Line key={index} label={line.label} value={line.conditional ? `(${t("{points} pt", { points: pt(line.amount) })})` : `−${t("{points} pt", { points: pt(line.amount) })}`} muted={line.conditional} tags={[line.limited ? t("Limited-time points") : null, line.conditional ? t("Only if conditions are met") : null].filter((tag): tag is string => !!tag)} />)}
      <div className="my-2 border-t" />
      <Line label={t("After points")} value={`${yen(totals.effective)}${!totals.shippingKnown ? ` ${t("+ shipping")}` : ""}`} converted={converted(totals.effective)} strong />
      {totals.conditionalPoints > 0 && <p className="mt-2 text-muted-foreground">{t("{amount} with conditions", { amount: yen(totals.effective - totals.conditionalPoints) })}{exchangeRate && ` / ${converted(totals.effective - totals.conditionalPoints)}`}{!totals.shippingKnown && ` ${t("+ shipping")}`} · {t("Not included above")}</p>}
      {!totals.shippingKnown && <p className="mt-2 text-muted-foreground">{t("Unknown shipping is extra in both currencies.")}</p>}
    </div>
  </details>;
}

function Line({ label, value, converted, strong, muted, tags = [] }: { label: string; value: string; converted?: string; strong?: boolean; muted?: boolean; tags?: string[] }) {
  return <div className={cn("flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1", muted && "text-muted-foreground", strong && "font-semibold")}>
    <span className="min-w-0 break-words">{label}{tags.map((tag) => <span key={tag} className="ml-1 inline-block text-[9px] font-normal text-muted-foreground">({tag})</span>)}</span><span className="min-w-0 break-words text-right">{value}{converted && <span className="block font-normal text-muted-foreground">{converted}</span>}</span>
  </div>;
}
