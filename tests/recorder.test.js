import { test } from "node:test";
import assert from "node:assert/strict";

import { CaptureError, startCapture } from "../app/static/recorder.js";

class FakeTrack extends EventTarget {
  stopped = false;
  stop() { this.stopped = true; }
}

class FakeStream {
  constructor() { this.tracks = [new FakeTrack()]; }
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks; }
}

class FakeRecorder extends EventTarget {
  state = "inactive";
  mimeType = "audio/webm;codecs=opus";
  constructor({ failOnStart = false } = {}) { super(); this.failOnStart = failOnStart; }
  start() {
    if (this.failOnStart) throw new DOMException("bad", "NotSupportedError");
    this.state = "recording";
  }
  stop() {
    if (this.state === "inactive") throw new DOMException("inactive", "InvalidStateError");
    this.state = "inactive";
    const data = new Event("dataavailable");
    data.data = new Blob(["abc"]);
    this.dispatchEvent(data);
    this.dispatchEvent(new Event("stop"));
  }
}

class FakeDoc extends EventTarget { hidden = false; }

function setup({ recorderOptions, createRecorder, getUserMedia } = {}) {
  const stream = new FakeStream();
  const recorder = new FakeRecorder(recorderOptions);
  const doc = new FakeDoc();
  let clock = 1000;
  const deps = {
    getUserMedia: getUserMedia ?? (async () => stream),
    createRecorder: createRecorder ?? (() => recorder),
    pageEvents: doc,
    now: () => clock,
  };
  return { stream, recorder, doc, deps, advance: (ms) => { clock += ms; } };
}

test("denied microphone permission rejects with code 'denied'", async () => {
  const { deps } = setup({
    getUserMedia: async () => { throw new DOMException("no", "NotAllowedError"); },
  });
  await assert.rejects(startCapture(deps), (e) => e instanceof CaptureError && e.code === "denied");
});

test("other getUserMedia failures reject with code 'unavailable'", async () => {
  const { deps } = setup({
    getUserMedia: async () => { throw new DOMException("none", "NotFoundError"); },
  });
  await assert.rejects(startCapture(deps), (e) => e.code === "unavailable");
});

test("recorder constructor failure rejects with 'start-failed' and releases the mic", async () => {
  const { deps, stream } = setup({
    createRecorder: () => { throw new DOMException("bad", "NotSupportedError"); },
  });
  await assert.rejects(startCapture(deps), (e) => e.code === "start-failed");
  assert.equal(stream.tracks[0].stopped, true);
});

test("recorder.start failure rejects with 'start-failed' and releases the mic", async () => {
  const { deps, stream } = setup({ recorderOptions: { failOnStart: true } });
  await assert.rejects(startCapture(deps), (e) => e.code === "start-failed");
  assert.equal(stream.tracks[0].stopped, true);
});

test("stop() resolves done with blob, duration and releases the mic", async () => {
  const { deps, stream, advance } = setup();
  const capture = await startCapture(deps);
  advance(2500);
  capture.stop();
  const result = await capture.done;
  assert.equal(result.durationMs, 2500);
  assert.equal(result.stoppedAt, 3500);
  assert.equal(result.blob.size, 3);
  assert.equal(result.blob.type, "audio/webm;codecs=opus");
  assert.equal(stream.tracks[0].stopped, true);
});

test("stop() twice is harmless", async () => {
  const { deps } = setup();
  const capture = await startCapture(deps);
  capture.stop();
  capture.stop();
  await capture.done;
});

test("page becoming hidden stops the recording", async () => {
  const { deps, doc, recorder } = setup();
  const capture = await startCapture(deps);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  await capture.done;
  assert.equal(recorder.state, "inactive");
});

test("visibilitychange while still visible does not stop", async () => {
  const { deps, doc, recorder } = setup();
  await startCapture(deps);
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(recorder.state, "recording");
});

test("pagehide stops the recording", async () => {
  const { deps, doc } = setup();
  const capture = await startCapture(deps);
  doc.dispatchEvent(new Event("pagehide"));
  await capture.done;
});

test("track muted (iOS interruption) stops the recording", async () => {
  const { deps, stream } = setup();
  const capture = await startCapture(deps);
  stream.tracks[0].dispatchEvent(new Event("mute"));
  await capture.done;
});

test("track ended stops the recording", async () => {
  const { deps, stream } = setup();
  const capture = await startCapture(deps);
  stream.tracks[0].dispatchEvent(new Event("ended"));
  await capture.done;
});

test("page events after the recording finished are ignored", async () => {
  const { deps, doc } = setup();
  const capture = await startCapture(deps);
  capture.stop();
  await capture.done;
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange")); // must not throw InvalidStateError
});
