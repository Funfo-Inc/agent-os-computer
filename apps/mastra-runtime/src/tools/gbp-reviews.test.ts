import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  gbpListReviewsTool,
  normalizeReview,
  parseSince,
  REVIEWS_ENOUGH_MATCHES,
  REVIEWS_MAX_PAGES_PER_CALL,
  REVIEWS_PAGE_SIZE,
  reviewMatches,
  reviewsMessage,
  scanReviews,
  type ReviewFilters,
  type ReviewsPage,
} from "./gbp.js";

const LOCATION = "accounts/111/locations/222";
const STARS = ["ONE", "TWO", "THREE", "FOUR", "FIVE"];

/** A review as Google's v4 API returns it. `n` counts back in days from 2026-12-10. */
function rawReview(n: number, options: { stars?: number; replied?: boolean } = {}) {
  const day = new Date(Date.UTC(2026, 11, 10) - n * 86_400_000).toISOString();
  return {
    name: `${LOCATION}/reviews/r${n}`,
    reviewId: `r${n}`,
    reviewer: { displayName: `Reviewer ${n}` },
    starRating: STARS[(options.stars ?? 5) - 1],
    comment: `Review ${n}`,
    createTime: day,
    updateTime: day,
    ...(options.replied ? { reviewReply: { comment: "Thank you!", updateTime: day } } : {}),
  };
}

/**
 * A location's reviews behind Google's paging: newest first, `size` a page,
 * the token is the index of the next review. Records every token asked for.
 */
function fakeGoogle(all: unknown[], size: number) {
  const asked: Array<string | null> = [];
  const fetchPage = async (pageToken: string | null): Promise<ReviewsPage> => {
    asked.push(pageToken);
    const start = pageToken ? Number(pageToken) : 0;
    const end = start + size;
    return {
      ok: true,
      reviews: all.slice(start, end),
      nextPageToken: end < all.length ? String(end) : null,
      averageRating: 4.2,
      totalReviewCount: all.length,
    };
  };
  return { fetchPage, asked };
}

describe("Business Profile reviews: one review", () => {
  it("keeps when it was written, when it was last edited and when it was answered", () => {
    const review = normalizeReview({
      ...rawReview(3, { stars: 2, replied: true }),
      updateTime: "2026-12-09T03:00:00Z",
      reviewReply: { comment: "Sorry about that.", updateTime: "2026-12-09T05:00:00Z" },
    });
    assert.equal(review?.star_rating, 2);
    assert.equal(review?.create_time, "2026-12-07T00:00:00.000Z");
    assert.equal(review?.update_time, "2026-12-09T03:00:00Z");
    assert.equal(review?.reply, "Sorry about that.");
    assert.equal(review?.reply_time, "2026-12-09T05:00:00Z");
    assert.equal(normalizeReview(rawReview(1))?.reply_time, null);
    assert.equal(normalizeReview({ comment: "no name" }), null);
  });

  it("reads `since` as a date or a full time, and refuses anything else", () => {
    assert.equal(parseSince("2026-12-01"), Date.UTC(2026, 11, 1));
    assert.equal(parseSince(" 2026-12-01T09:00:00+09:00 "), Date.UTC(2026, 11, 1));
    assert.equal(parseSince("2026-12-01T00:00:00Z"), Date.UTC(2026, 11, 1));
    for (const bad of ["yesterday", "12/01/2026", "2026-13-45", "", "1733011200"]) {
      assert.equal(parseSince(bad), null, bad);
    }
  });

  it("matches on the date, the reply and the stars together", () => {
    const review = normalizeReview(rawReview(5, { stars: 2 }));
    assert.ok(review);
    const matches = (filters: ReviewFilters) => reviewMatches(review, filters);
    assert.equal(matches({}), true);
    assert.equal(matches({ unrepliedOnly: true, maxStars: 2 }), true);
    assert.equal(matches({ minStars: 3 }), false);
    assert.equal(matches({ maxStars: 1 }), false);
    assert.equal(matches({ sinceMs: Date.UTC(2026, 11, 5) }), true);
    assert.equal(matches({ sinceMs: Date.UTC(2026, 11, 6) }), false);
    const answered = normalizeReview(rawReview(5, { replied: true }));
    assert.ok(answered);
    assert.equal(reviewMatches(answered, { unrepliedOnly: true }), false);
    // No star rating: can't be said to be in a star range.
    const unrated = normalizeReview({ ...rawReview(1), starRating: "STAR_RATING_UNSPECIFIED" });
    assert.ok(unrated);
    assert.equal(reviewMatches(unrated, { maxStars: 5 }), false);
    assert.equal(reviewMatches(unrated, { unrepliedOnly: true }), true);
  });
});

describe("Business Profile reviews: paging", () => {
  // 130 reviews, one a day going back; every 10th is unanswered, every 7th has 1 star.
  const all = Array.from({ length: 130 }, (_, n) =>
    rawReview(n, { replied: n % 10 !== 0, stars: n % 7 === 0 ? 1 : 5 }),
  );

  it("with no filter it is one page, and says there are more", async () => {
    const google = fakeGoogle(all, REVIEWS_PAGE_SIZE);
    const scan = await scanReviews({ fetchPage: google.fetchPage, filters: {} });
    assert.deepEqual(google.asked, [null]);
    assert.equal(scan.reviews.length, 50);
    assert.equal(scan.checked, 50);
    assert.equal(scan.complete, false);
    assert.equal(scan.nextPageToken, "50");
    assert.equal(scan.totalReviewCount, 130);
    assert.match(reviewsMessage(scan, {}), /^Returned 50 reviews of the location's 130, newest first\. There are more: call again/);
  });

  it("pageToken continues where the last call stopped, to the end of the list", async () => {
    const google = fakeGoogle(all, REVIEWS_PAGE_SIZE);
    const second = await scanReviews({ fetchPage: google.fetchPage, filters: {}, pageToken: "50" });
    const third = await scanReviews({ fetchPage: google.fetchPage, filters: {}, pageToken: second.nextPageToken });
    assert.deepEqual(google.asked, ["50", "100"]);
    assert.equal(second.reviews[0]?.name, `${LOCATION}/reviews/r50`);
    assert.equal(third.reviews.length, 30);
    assert.equal(third.complete, true);
    assert.equal(third.nextPageToken, null);
    assert.match(reviewsMessage(third, {}), /That is the end of the list\./);
  });

  it("unreplied_only reads every page by itself and returns only the unanswered ones", async () => {
    const google = fakeGoogle(all, REVIEWS_PAGE_SIZE);
    const filters = { unrepliedOnly: true };
    const scan = await scanReviews({ fetchPage: google.fetchPage, filters });
    assert.deepEqual(google.asked, [null, "50", "100"]);
    assert.equal(scan.checked, 130);
    assert.deepEqual(scan.reviews.map((r) => r.name.split("/").pop()), [
      "r0", "r10", "r20", "r30", "r40", "r50", "r60", "r70", "r80", "r90", "r100", "r110", "r120",
    ]);
    assert.equal(scan.unreplied, 13);
    assert.equal(scan.complete, true);
    assert.equal(reviewsMessage(scan, filters), "Checked 130 reviews of the location's 130 and 13 matched. Nothing is left to check.");
  });

  it("since stops at the first page that holds an older review", async () => {
    const google = fakeGoogle(all, REVIEWS_PAGE_SIZE);
    // 2026-10-01 is 70 days before 2026-12-10: reviews r0..r70 are in range.
    const filters = { sinceMs: Date.UTC(2026, 9, 1) };
    // The first page alone is enough matches for one answer, so it stops there with a token.
    const first = await scanReviews({ fetchPage: google.fetchPage, filters });
    assert.deepEqual(google.asked, [null]);
    assert.equal(first.reviews.length, 50);
    assert.equal(first.complete, false);
    assert.equal(first.nextPageToken, "50");
    assert.match(reviewsMessage(first, filters), /and 50 matched\. NOT finished/);
    // The second page holds r50..r99: r71 and older are out of range, so it is the last one read.
    const second = await scanReviews({ fetchPage: google.fetchPage, filters, pageToken: first.nextPageToken });
    assert.deepEqual(google.asked, [null, "50"]);
    assert.equal(second.checked, 50);
    assert.equal(second.reviews.length, 21);
    assert.equal(second.reviews.at(-1)?.name, `${LOCATION}/reviews/r70`);
    assert.equal(second.complete, true);
    assert.equal(second.nextPageToken, null);
    // Counts cover the reviews in range only: of r50..r70, r56, r63 and r70 have 1 star.
    assert.equal(second.stars["1"], 3);
    assert.equal(second.stars["5"], 18);
    assert.equal(second.unreplied, 3);
    assert.match(reviewsMessage(second, filters), /Nothing is left to check back to `since`\.$/);
  });

  it("filters combine: unanswered 1-star reviews since a date", async () => {
    const google = fakeGoogle(all, REVIEWS_PAGE_SIZE);
    const scan = await scanReviews({
      fetchPage: google.fetchPage,
      filters: { sinceMs: Date.UTC(2026, 9, 1), unrepliedOnly: true, maxStars: 2 },
    });
    // Unanswered (every 10th) and 1 star (every 7th), within 70 days: r0 and r70.
    assert.deepEqual(scan.reviews.map((r) => r.name.split("/").pop()), ["r0", "r70"]);
  });

  it("stops at the page limit with a token, and says the rest is unchecked", async () => {
    const many = Array.from({ length: 2_500 }, (_, n) => rawReview(n, { replied: n !== 2_400 }));
    const google = fakeGoogle(many, REVIEWS_PAGE_SIZE);
    const filters = { unrepliedOnly: true };
    const first = await scanReviews({ fetchPage: google.fetchPage, filters });
    assert.equal(google.asked.length, REVIEWS_MAX_PAGES_PER_CALL);
    assert.equal(first.checked, 1_000);
    assert.equal(first.reviews.length, 0);
    assert.equal(first.complete, false);
    assert.equal(first.nextPageToken, "1000");
    assert.match(
      reviewsMessage(first, filters),
      /^Checked 1,000 reviews of the location's 2,500 and 0 matched\. NOT finished, older reviews are still unchecked/,
    );
    // The same options and the token reach the one unanswered review.
    const second = await scanReviews({ fetchPage: google.fetchPage, filters, pageToken: first.nextPageToken });
    const third = await scanReviews({ fetchPage: google.fetchPage, filters, pageToken: second.nextPageToken });
    assert.equal(second.reviews.length, 0);
    assert.deepEqual(third.reviews.map((r) => r.name), [`${LOCATION}/reviews/r2400`]);
    assert.equal(third.complete, true);
  });

  it("stops once it has enough matches, but only at the end of a page", async () => {
    // Nobody was answered: every review matches.
    const unanswered = Array.from({ length: 400 }, (_, n) => rawReview(n));
    // Pages of 30: after two pages there are 60 matches, past the 50 that are enough.
    const google = fakeGoogle(unanswered, 30);
    const scan = await scanReviews({ fetchPage: google.fetchPage, filters: { unrepliedOnly: true } });
    assert.deepEqual(google.asked, [null, "30"]);
    assert.ok(scan.reviews.length >= REVIEWS_ENOUGH_MATCHES);
    assert.equal(scan.reviews.length, 60);
    // Nothing on the second page was dropped: the token continues after all of it.
    assert.equal(scan.nextPageToken, "60");
    assert.equal(scan.complete, false);
  });

  it("when Google refuses a later page, the earlier pages still count and the token retries that page", async () => {
    const google = fakeGoogle(all, REVIEWS_PAGE_SIZE);
    let calls = 0;
    const filters = { unrepliedOnly: true };
    const scan = await scanReviews({
      fetchPage: async (token) => {
        calls += 1;
        return calls === 2 ? { ok: false, message: "Google's request limit was reached" } : google.fetchPage(token);
      },
      filters,
    });
    assert.equal(scan.ok, true);
    assert.equal(scan.checked, 50);
    assert.equal(scan.reviews.length, 5);
    assert.equal(scan.complete, false);
    assert.equal(scan.nextPageToken, "50");
    assert.match(reviewsMessage(scan, filters), /Google refused the next page \(Google's request limit was reached\)/);
  });

  it("when Google refuses the first page, that is an error", async () => {
    const scan = await scanReviews({
      fetchPage: async () => ({ ok: false, message: "HTTP 403" }),
      filters: { unrepliedOnly: true },
    });
    assert.equal(scan.ok, false);
    assert.equal(scan.error, "HTTP 403");
  });

  it("a token Google repeats ends the list instead of looping", async () => {
    let calls = 0;
    const scan = await scanReviews({
      fetchPage: async () => {
        calls += 1;
        return { ok: true, reviews: [rawReview(calls)], nextPageToken: "same", averageRating: null, totalReviewCount: null };
      },
      filters: { unrepliedOnly: true },
    });
    assert.equal(calls, 2);
    assert.equal(scan.complete, true);
  });
});

describe("Business Profile reviews: the tool", () => {
  type Result = {
    status: string;
    message: string;
    reviews: Array<{ name: string }>;
    checked: number;
    complete: boolean;
    counts: { unreplied: number; stars: Record<string, number> };
    next_page_token: string | null;
    total_review_count: number | null;
  };
  const run = (input: unknown) =>
    (gbpListReviewsTool.execute as unknown as (i: unknown, c: unknown) => Promise<Result>)(input, {
      requestContext: { get: (key: string) => (key === "agent_slug" ? "reviews" : undefined) },
    });

  function env() {
    process.env.TENANT_ID = "test-tenant";
    process.env.FUNFO_GATEWAY_SECRET = "test-gateway-secret";
    process.env.MASTRA_ROOT = mkdtempSync(join(tmpdir(), "gbp-reviews-"));
    process.env.APP_URL = "https://agent-os.test";
  }

  it("refuses a `since` it can't read, and stars the wrong way round, before calling anything", async (t) => {
    const calls: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: unknown) => {
      calls.push(String(input));
      return new Response("{}", { status: 500 });
    });
    const badDate = await run({ location: LOCATION, since: "last week" });
    assert.equal(badDate.status, "error");
    assert.match(badDate.message, /isn't a date/);
    const badStars = await run({ location: LOCATION, min_stars: 4, max_stars: 2 });
    assert.equal(badStars.status, "error");
    assert.match(badStars.message, /min_stars is above max_stars/);
    assert.deepEqual(calls, []);
  });

  it("asks Google for 50 a page, newest update first, and follows its token", async (t) => {
    env();
    const all = Array.from({ length: 70 }, (_, n) => rawReview(n, { replied: n !== 65 }));
    const asked: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: unknown) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/runtime/gbp/token") {
        return new Response(JSON.stringify({ accessToken: "token" }), { status: 200 });
      }
      asked.push(`${url.pathname}?${url.searchParams.toString()}`);
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      const size = Number(url.searchParams.get("pageSize"));
      return new Response(
        JSON.stringify({
          reviews: all.slice(start, start + size),
          averageRating: 4.5,
          totalReviewCount: all.length,
          ...(start + size < all.length ? { nextPageToken: String(start + size) } : {}),
        }),
        { status: 200 },
      );
    });
    const result = await run({ location: LOCATION, unreplied_only: true });
    assert.deepEqual(asked, [
      `/v4/${LOCATION}/reviews?orderBy=updateTime+desc&pageSize=50`,
      `/v4/${LOCATION}/reviews?orderBy=updateTime+desc&pageSize=50&pageToken=50`,
    ]);
    assert.equal(result.status, "ok");
    assert.deepEqual(result.reviews.map((r) => r.name), [`${LOCATION}/reviews/r65`]);
    assert.equal(result.checked, 70);
    assert.equal(result.complete, true);
    assert.equal(result.counts.unreplied, 1);
    assert.equal(result.counts.stars["5"], 70);
    assert.equal(result.next_page_token, null);
    assert.equal(result.total_review_count, 70);
  });

  it("says to connect when the agent has no Google connection", async (t) => {
    env();
    t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 404 }));
    const result = await run({ location: LOCATION });
    assert.equal(result.status, "needs_auth");
    assert.match(result.message, /request_connection/);
    assert.deepEqual(result.reviews, []);
  });
});
