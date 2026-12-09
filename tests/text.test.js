import { test } from "node:test";
import assert from "node:assert/strict";

import {
  appendTranscript,
  formatDuration,
  isTooShort,
  pickMimeType,
} from "../app/static/text.js";

test("appendTranscript into empty field returns the transcript", () => {
  assert.equal(appendTranscript("", "Olá"), "Olá");
});

test("appendTranscript separates with one space", () => {
  assert.equal(appendTranscript("Primeira parte.", "Segunda."), "Primeira parte. Segunda.");
});

test("appendTranscript does not add a space after existing whitespace", () => {
  assert.equal(appendTranscript("Linha\n", "nova"), "Linha\nnova");
});

test("appendTranscript ignores empty or blank additions", () => {
  assert.equal(appendTranscript("Texto", ""), "Texto");
  assert.equal(appendTranscript("Texto", "   "), "Texto");
});

test("formatDuration formats m:ss", () => {
  assert.equal(formatDuration(0), "0:00");
  assert.equal(formatDuration(42_500), "0:42");
  assert.equal(formatDuration(300_000), "5:00");
});

test("isTooShort is true below one second", () => {
  assert.equal(isTooShort(999), true);
  assert.equal(isTooShort(1000), false);
});

test("pickMimeType returns the first supported type", () => {
  assert.equal(pickMimeType((t) => t === "audio/mp4"), "audio/mp4");
  assert.equal(pickMimeType(() => true), "audio/webm;codecs=opus");
  assert.equal(pickMimeType(() => false), "");
});
