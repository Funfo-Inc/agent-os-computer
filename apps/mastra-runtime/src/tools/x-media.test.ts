import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";

import type { FetchLike, XCredentials } from "./x-api.js";
import {
  X_UPLOAD_SEGMENT_BYTES,
  parseXVideoProbe,
  planXVideo,
  prepareXVideo,
  setXMediaTestHooks,
  uploadXVideo,
  xConversionArgs,
  xVideoLimitProblem,
  type XVideoProbe,
} from "./x-media.js";
import { publishXPosts, sendXDm, xDmSendProblem, xDmSendTool, xPostProblem, xPostTool } from "./x.js";

const CREDS: XCredentials = {
  apiKey: "key",
  apiSecret: "secret",
  accessToken: "1234567890-abcdef",
  accessTokenSecret: "token-secret",
};
const SELF = "1234567890";

/** A fake X that records requests and answers from a script. */
function fakeX(answers: Array<{ status: number; body: unknown }>) {
  const requests: Array<{ url: string; method: string; body: unknown }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    requests.push({
      url,
      method: String(init.method),
      body: typeof init.body === "string" ? JSON.parse(init.body) : init.body,
    });
    const answer = answers.shift() ?? { status: 500, body: { title: "no scripted answer" } };
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  };
  return { requests, fetchImpl };
}

const COMPLIANT: XVideoProbe = {
  durationSeconds: 12,
  videoStreamIndex: 0,
  videoCodec: "h264",
  width: 1280,
  height: 720,
  pixelFormat: "yuv420p",
  fps: 30,
  fieldOrder: "progressive",
  audioCodec: "aac",
  audioProfile: "LC",
  audioChannels: 2,
};

const IPHONE: XVideoProbe = {
  ...COMPLIANT,
  videoCodec: "hevc",
  pixelFormat: "yuv420p10le",
  width: 1080,
  height: 1920,
  fps: 29.97,
};

let dir = "";
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "x-media-test-"));
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});
afterEach(() => setXMediaTestHooks(null));

async function fileOf(name: string, size: number): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, Buffer.alloc(size, 7));
  return path;
}

describe("reading a video with ffprobe", () => {
  it("applies rotation, skips a cover image, and reads the frame rate", () => {
    const probe = parseXVideoProbe(
      JSON.stringify({
        streams: [
          { index: 0, codec_type: "video", codec_name: "mjpeg", width: 600, height: 600, disposition: { attached_pic: 1 } },
          {
            index: 1,
            codec_type: "video",
            codec_name: "hevc",
            pix_fmt: "yuv420p10le",
            width: 1920,
            height: 1080,
            avg_frame_rate: "30000/1001",
            field_order: "progressive",
            side_data_list: [{ rotation: -90 }],
          },
          { index: 2, codec_type: "audio", codec_name: "aac", profile: "LC", channels: 2 },
        ],
        format: { duration: "14.233" },
      }),
    );
    assert.equal(probe?.videoStreamIndex, 1);
    assert.equal(probe?.videoCodec, "hevc");
    assert.deepEqual([probe?.width, probe?.height], [1080, 1920], "a phone held upright");
    assert.ok(Math.abs((probe?.fps ?? 0) - 29.97) < 0.01);
    assert.equal(probe?.durationSeconds, 14.233);
    assert.equal(probe?.audioCodec, "aac");
  });

  it("gives null for output that isn't ffprobe JSON", () => {
    assert.equal(parseXVideoProbe("not json"), null);
  });
});

describe("what a video needs before X takes it", () => {
  it("sends an H.264 MP4 or MOV as it is", () => {
    assert.deepEqual(planXVideo(COMPLIANT, ".mp4"), { conversion: null });
    assert.deepEqual(planXVideo(COMPLIANT, ".mov"), { conversion: null });
  });

  it("re-encodes an iPhone's HEVC and keeps its AAC audio", () => {
    const plan = planXVideo(IPHONE, ".mov");
    assert.ok("conversion" in plan && plan.conversion);
    assert.equal(plan.conversion.video, "encode");
    assert.equal(plan.conversion.audio, "copy");
    assert.deepEqual(plan.conversion.filters, [], "1920 tall is within X's size");
    assert.deepEqual(plan.conversion.reasons, ["HEVC (H.265) video → H.264", "yuv420p10le colour → yuv420p"]);
  });

  it("turns a WebM recording into an MP4", () => {
    const plan = planXVideo({ ...COMPLIANT, videoCodec: "vp9", audioCodec: "opus", audioProfile: null }, ".webm");
    assert.ok("conversion" in plan && plan.conversion);
    assert.equal(plan.conversion.audio, "encode");
    assert.deepEqual(plan.conversion.reasons, ["WEBM → MP4", "VP9 video → H.264", "Opus audio → AAC"]);
  });

  it("scales 4K down and caps the frame rate at 60", () => {
    const plan = planXVideo({ ...COMPLIANT, width: 3840, height: 2160, fps: 120 }, ".mp4");
    assert.ok("conversion" in plan && plan.conversion);
    assert.deepEqual(plan.conversion.filters, ["fps=60", "scale=1920:1080"]);
  });

  it("fixes only the audio when only the audio is wrong", () => {
    const heAac = planXVideo({ ...COMPLIANT, audioProfile: "HE-AAC" }, ".mp4");
    assert.ok("conversion" in heAac && heAac.conversion);
    assert.equal(heAac.conversion.video, "copy");
    assert.equal(heAac.conversion.audio, "encode");
    const surround = planXVideo({ ...COMPLIANT, audioChannels: 6 }, ".mp4");
    assert.ok("conversion" in surround && surround.conversion);
    assert.deepEqual(surround.conversion.reasons, ["6-channel audio → stereo"]);
  });

  it("refuses what converting can't fix", () => {
    assert.match((planXVideo({ ...COMPLIANT, width: 2000, height: 500 }, ".mp4") as { problem: string }).problem, /between 1:3 and 3:1/);
    assert.match((planXVideo({ ...COMPLIANT, videoCodec: null }, ".mp4") as { problem: string }).problem, /no picture/);
  });
});

describe("X's length and size caps", () => {
  it("names Premium only once the account is known not to have it", () => {
    const long = 25 * 60;
    assert.match(xVideoLimitProblem(long, 1, "post", null) ?? "", /up to 20:00\. Shorten/);
    assert.match(xVideoLimitProblem(long, 1, "post", false) ?? "", /2:05:00 with X Premium, which this account doesn't have/);
    assert.equal(xVideoLimitProblem(long, 1, "post", true), null);
    assert.doesNotMatch(xVideoLimitProblem(3 * 3600, 1, "post", false) ?? "", /Premium/, "too long even with Premium");
  });

  it("holds DMs to 2:20 and 512 MB without Premium", () => {
    assert.match(xVideoLimitProblem(180, 1, "dm", false) ?? "", /up to 2:20 \(10:00 with X Premium/);
    assert.match(xVideoLimitProblem(60, 600 * 1000 * 1000, "dm", false) ?? "", /600 MB; video in a DM can be up to 512 MB/);
    assert.match(xVideoLimitProblem(0.2, 1, "post", null) ?? "", /half a second/);
    assert.equal(xVideoLimitProblem(60, 100, "dm", null), null);
  });
});

describe("the ffmpeg command", () => {
  it("copies what fits and maps the picture stream by index", () => {
    const args = xConversionArgs("in.mov", "out.mp4", { video: "copy", audio: "encode", filters: [], reasons: [] }, 1);
    assert.deepEqual(args.slice(args.indexOf("-map"), args.indexOf("-map") + 4), ["-map", "0:1", "-map", "0:a:0?"]);
    assert.ok(args.join(" ").includes("-c:v copy -c:a aac -b:a 128k -ac 2"));
    assert.equal(args.at(-1), "out.mp4");
  });

  it("re-encodes to H.264 yuv420p with the filters, and drops absent audio", () => {
    const args = xConversionArgs("in.webm", "out.mp4", { video: "encode", audio: "none", filters: ["fps=60", "scale=1920:1080"], reasons: [] }, null).join(" ");
    assert.ok(args.includes("-c:v libx264 -profile:v high"));
    assert.ok(args.includes("-pix_fmt yuv420p -vf fps=60,scale=1920:1080"));
    assert.ok(args.includes("-map 0:v:0"));
    assert.ok(args.includes("-an"));
    assert.ok(args.includes("-movflags +faststart"));
  });
});

describe("preparing a workspace video", () => {
  it("sends a compliant file untouched, without ffmpeg or a Premium lookup", async () => {
    const abs = await fileOf("ok.mp4", 100);
    let converted = false;
    let premiumLookups = 0;
    setXMediaTestHooks({ probe: async () => COMPLIANT, convert: async () => { converted = true; } });
    const video = await prepareXVideo({ abs, rel: "ok.mp4", size: 100 }, "post", async () => { premiumLookups += 1; return false; });
    assert.equal(video.path, abs);
    assert.equal(video.mime, "video/mp4");
    assert.deepEqual(video.converted, []);
    assert.equal(converted, false);
    assert.equal(premiumLookups, 0);
  });

  it("converts an iPhone clip into a temporary MP4 and removes it afterwards", async () => {
    const abs = await fileOf("IMG_0001.MOV", 100);
    let output = "";
    setXMediaTestHooks({
      probe: async () => IPHONE,
      convert: async (args) => {
        output = args.at(-1) ?? "";
        await writeFile(output, Buffer.alloc(42));
      },
    });
    const video = await prepareXVideo({ abs, rel: "IMG_0001.MOV", size: 100 }, "post", async () => false);
    assert.equal(video.path, output);
    assert.equal(video.size, 42);
    assert.equal(video.mime, "video/mp4");
    assert.deepEqual(video.converted, ["HEVC (H.265) video → H.264", "yuv420p10le colour → yuv420p"]);
    await video.cleanup();
    await assert.rejects(stat(dirname(output)), /ENOENT/);
  });

  it("explains a failed conversion and leaves nothing behind", async () => {
    const abs = await fileOf("broken.mov", 100);
    let output = "";
    setXMediaTestHooks({
      probe: async () => IPHONE,
      convert: async (args) => {
        output = args.at(-1) ?? "";
        throw new Error("Invalid data found when processing input");
      },
    });
    await assert.rejects(
      prepareXVideo({ abs, rel: "broken.mov", size: 100 }, "post", async () => false),
      /`broken\.mov` needed converting for X \(HEVC.*\) and that failed: Invalid data/,
    );
    await assert.rejects(stat(dirname(output)), /ENOENT/);
  });

  it("looks up Premium only for a clip over the standard caps", async () => {
    const abs = await fileOf("long.mp4", 100);
    setXMediaTestHooks({ probe: async () => ({ ...COMPLIANT, durationSeconds: 25 * 60 }) });
    let lookups = 0;
    await assert.rejects(
      prepareXVideo({ abs, rel: "long.mp4", size: 100 }, "post", async () => { lookups += 1; return false; }),
      /`long\.mp4` is 25:00 long.*with X Premium, which this account doesn't have/,
    );
    assert.equal(lookups, 1);
    const video = await prepareXVideo({ abs, rel: "long.mp4", size: 100 }, "post", async () => true);
    assert.equal(video.seconds, 25 * 60);
  });

  it("refuses a file ffprobe can't read", async () => {
    const abs = await fileOf("notes.mp4", 10);
    setXMediaTestHooks({ probe: async () => null });
    await assert.rejects(prepareXVideo({ abs, rel: "notes.mp4", size: 10 }, "post", async () => false), /Couldn't read `notes\.mp4` as a video/);
  });
});

describe("X's chunked upload", () => {
  it("sends INIT, one APPEND per 4 MiB segment, FINALIZE, then waits for processing", async () => {
    const size = 2 * X_UPLOAD_SEGMENT_BYTES + 1000;
    const path = await fileOf("big.mp4", size);
    const pauses: number[] = [];
    setXMediaTestHooks({ pause: async (ms) => { pauses.push(ms); } });
    const x = fakeX([
      { status: 200, body: { data: { id: "m9", media_key: "7_m9" } } },
      { status: 200, body: {} },
      { status: 200, body: {} },
      { status: 200, body: {} },
      { status: 200, body: { data: { id: "m9", processing_info: { state: "pending", check_after_secs: 1 } } } },
      { status: 200, body: { data: { processing_info: { state: "in_progress", check_after_secs: 3 } } } },
      { status: 200, body: { data: { processing_info: { state: "succeeded" } } } },
    ]);
    const id = await uploadXVideo(CREDS, { path, size, mime: "video/mp4" }, "tweet_video", x.fetchImpl);
    assert.equal(id, "m9");
    assert.deepEqual(x.requests[0], {
      url: "https://api.x.com/2/media/upload/initialize",
      method: "POST",
      body: { media_type: "video/mp4", total_bytes: size, media_category: "tweet_video" },
    });
    const appends = x.requests.slice(1, 4);
    assert.ok(appends.every((r) => r.url === "https://api.x.com/2/media/upload/m9/append"));
    const forms = appends.map((r) => r.body as FormData);
    assert.deepEqual(forms.map((f) => f.get("segment_index")), ["0", "1", "2"]);
    assert.deepEqual(forms.map((f) => (f.get("media") as Blob).size), [X_UPLOAD_SEGMENT_BYTES, X_UPLOAD_SEGMENT_BYTES, 1000]);
    assert.equal(x.requests[4]?.url, "https://api.x.com/2/media/upload/m9/finalize");
    const status = new URL(x.requests[5]!.url);
    assert.equal(status.pathname, "/2/media/upload");
    assert.equal(status.searchParams.get("command"), "STATUS");
    assert.equal(status.searchParams.get("media_id"), "m9");
    assert.deepEqual(pauses, [1000, 3000]);
  });

  it("re-sends a segment X dropped", async () => {
    const path = await fileOf("small.mp4", 10);
    setXMediaTestHooks({ pause: async () => {} });
    const x = fakeX([
      { status: 200, body: { data: { id: "m1" } } },
      { status: 503, body: { title: "Service Unavailable" } },
      { status: 200, body: {} },
      { status: 200, body: { data: { id: "m1" } } },
    ]);
    assert.equal(await uploadXVideo(CREDS, { path, size: 10, mime: "video/mp4" }, "tweet_video", x.fetchImpl), "m1");
    assert.equal(x.requests.filter((r) => r.url.endsWith("/append")).length, 2);
  });

  it("reports X's reason when processing fails", async () => {
    const path = await fileOf("bad.mp4", 10);
    setXMediaTestHooks({ pause: async () => {} });
    const x = fakeX([
      { status: 200, body: { data: { id: "m1" } } },
      { status: 200, body: {} },
      { status: 200, body: { data: { processing_info: { state: "failed", error: { name: "InvalidMedia", message: "Unsupported video codec" } } } } },
    ]);
    await assert.rejects(
      uploadXVideo(CREDS, { path, size: 10, mime: "video/mp4" }, "tweet_video", x.fetchImpl),
      /couldn't process the video: Unsupported video codec\. Nothing was posted/,
    );
  });

  it("gives up after waiting ten minutes for processing", async () => {
    const path = await fileOf("slow.mp4", 10);
    let clock = 0;
    setXMediaTestHooks({ pause: async () => {}, now: () => (clock += 4 * 60_000) });
    const pending = { status: 200, body: { data: { processing_info: { state: "in_progress", check_after_secs: 5 } } } };
    const x = fakeX([{ status: 200, body: { data: { id: "m1" } } }, { status: 200, body: {} }, pending, pending, pending, pending]);
    await assert.rejects(
      uploadXVideo(CREDS, { path, size: 10, mime: "video/mp4" }, "tweet_video", x.fetchImpl),
      /still processing the video after 10 minutes/,
    );
  });
});

describe("video on posts and DMs", () => {
  it("attaches the uploaded video to the first post", async () => {
    const path = await fileOf("clip.mp4", 10);
    const x = fakeX([
      { status: 200, body: { data: { id: "v1" } } },
      { status: 200, body: {} },
      { status: 200, body: { data: { id: "v1" } } },
      { status: 201, body: { data: { id: "10", text: "watch" } } },
    ]);
    const result = await publishXPosts(CREDS, { posts: ["watch"] }, { video: { path, size: 10, mime: "video/mp4" } }, x.fetchImpl);
    assert.deepEqual(result.posted.map((p) => p.id), ["10"]);
    assert.deepEqual(x.requests[3]?.body, { text: "watch", media: { media_ids: ["v1"] } });
  });

  it("never prepares a video for a DM it refuses", async () => {
    let prepared = false;
    const x = fakeX([
      { status: 200, body: { data: { id: "88", username: "stranger" } } },
      { status: 200, body: { data: [{ id: "e1", sender_id: SELF }] } },
    ]);
    await assert.rejects(
      sendXDm(CREDS, { to: "@stranger", text: "hi", video: "clip.mp4" }, { video: async () => { prepared = true; throw new Error("unreachable"); } }, x.fetchImpl),
      /hasn't messaged the account/,
    );
    assert.equal(prepared, false);
  });

  it("uploads a DM video as a DM video", async () => {
    const path = await fileOf("dm.mp4", 10);
    const x = fakeX([
      { status: 200, body: { data: [{ id: "e3", sender_id: "77" }] } },
      { status: 200, body: { data: { id: "v2" } } },
      { status: 200, body: {} },
      { status: 200, body: { data: { id: "v2" } } },
      { status: 201, body: { data: { dm_conversation_id: "c", dm_event_id: "e9" } } },
    ]);
    await sendXDm(CREDS, { to: "77", text: "here", video: "dm.mp4" }, { video: async () => ({ path, size: 10, mime: "video/mp4" }) }, x.fetchImpl);
    assert.equal((x.requests[1]?.body as { media_category?: string }).media_category, "dm_video");
    assert.deepEqual(x.requests[4]?.body, { text: "here", attachments: [{ media_id: "v2" }] });
  });

  it("checks the video's place before the approval card", async () => {
    assert.match(xPostProblem({ posts: ["hi"], images: ["a.png"], video: "b.mp4" }) ?? "", /4 images or one video, not both/);
    assert.match(xPostProblem({ posts: ["hi"], video: "clip.mkv" }) ?? "", /isn't a video file/);
    assert.equal(xPostProblem({ posts: [""], video: "clip.MOV" }), null, "a video post needs no text");
    assert.match(xDmSendProblem({ to: "@a", text: "hi", image: "a.png", video: "b.mp4" }) ?? "", /one image or one video, not both/);
    assert.equal(xDmSendProblem({ to: "@a", text: "", video: "b.webm" }), null);
    assert.equal(xPostTool.requireApproval, false, "confirmation never suspends a tool");
    assert.equal(xDmSendTool.requireApproval, false, "confirmation never suspends a tool");

  });
});
