import assert from "node:assert/strict";
import { test } from "node:test";
import { uploadAttachmentDirect } from "./attachment-upload";

const attachment = {
  driveObjectId: "object-1",
  filename: "report.csv",
  mimeType: "text/csv",
  sizeBytes: 10,
  downloadUrl: "https://files.example/report.csv",
};

test("upload progress stays below complete until finalize succeeds", async (t) => {
  const progress: number[] = [];
  const calls: string[] = [];
  const controller = new AbortController();
  class Xhr {
    status = 200;
    upload: {
      onprogress?: (event: {
        lengthComputable: boolean;
        loaded: number;
        total: number;
      }) => void;
    } = {};
    onload?: () => void;
    open(method: string, url: string) {
      assert.equal(method, "PUT");
      assert.equal(url, "https://upload.example/object-1");
    }
    setRequestHeader(name: string, value: string) {
      assert.equal(name, "Content-Type");
      assert.equal(value, "text/csv");
    }
    send() {
      this.upload.onprogress?.({
        lengthComputable: true,
        loaded: 5,
        total: 10,
      });
      this.upload.onprogress?.({
        lengthComputable: true,
        loaded: 10,
        total: 10,
      });
      this.onload?.();
    }
  }
  const previous = Object.getOwnPropertyDescriptor(
    globalThis,
    "XMLHttpRequest",
  );
  Object.defineProperty(globalThis, "XMLHttpRequest", {
    value: Xhr,
    configurable: true,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "XMLHttpRequest", previous);
    else Reflect.deleteProperty(globalThis, "XMLHttpRequest");
  });
  const apiFetch: typeof fetch = async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.signal, controller.signal);
    if (String(url).endsWith("/finalize")) {
      assert.deepEqual(progress, [0.5, 0.99]);
      assert.deepEqual(JSON.parse(String(init?.body)), {
        objectId: "object-1",
      });
      return Response.json({ attachment });
    }
    return Response.json({
      object: { id: "object-1" },
      uploadUrl: "https://upload.example/object-1",
      attachment: { mimeType: "text/csv" },
    });
  };
  assert.deepEqual(
    await uploadAttachmentDirect(
      apiFetch,
      new File(["month,100"], "report.csv", { type: "text/csv" }),
      {
        signal: controller.signal,
        onProgress: (value) => progress.push(value),
      },
    ),
    attachment,
  );
  assert.deepEqual(progress, [0.5, 0.99, 1]);
  assert.deepEqual(calls, [
    "/api/chat/attachments",
    "/api/chat/attachments/finalize",
  ]);
});

test("aborting a PUT stops the request and never finalizes it", async (t) => {
  const controller = new AbortController();
  let aborted = false;
  let requests = 0;
  class Xhr {
    upload = {};
    onabort?: () => void;
    open() {}
    setRequestHeader() {}
    send() {
      controller.abort();
    }
    abort() {
      aborted = true;
      this.onabort?.();
    }
  }
  const previous = Object.getOwnPropertyDescriptor(
    globalThis,
    "XMLHttpRequest",
  );
  Object.defineProperty(globalThis, "XMLHttpRequest", {
    value: Xhr,
    configurable: true,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "XMLHttpRequest", previous);
    else Reflect.deleteProperty(globalThis, "XMLHttpRequest");
  });
  const apiFetch: typeof fetch = async () => {
    requests++;
    return Response.json({
      object: { id: "object-1" },
      uploadUrl: "https://upload.example/object-1",
      attachment: { mimeType: "text/csv" },
    });
  };
  const file = new File(["data"], "report.csv", { type: "text/csv" });
  await assert.rejects(
    uploadAttachmentDirect(apiFetch, file, { signal: controller.signal }),
    { name: "AbortError" },
  );
  assert.equal(aborted, true);
  assert.equal(requests, 1);
  await assert.rejects(
    uploadAttachmentDirect(apiFetch, file, { signal: controller.signal }),
    { name: "AbortError" },
  );
  assert.equal(
    requests,
    1,
    "an already cancelled upload never starts a request",
  );
});
