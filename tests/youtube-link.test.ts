import { describe, expect, it } from "vitest";
import { readStart, readYouTubeLink } from "../src/lib/sources/youtube-link";

const ID = "aqz-KE-bpKQ";

describe("readYouTubeLink", () => {
  it.each([
    [`https://www.youtube.com/watch?v=${ID}`, 0],
    [`https://www.youtube.com/watch?list=abc&v=${ID}&t=90`, 90],
    [`http://m.youtube.com/watch?v=${ID}&t=1m30s`, 90],
    [`youtube.com/watch?v=${ID}#t=15`, 15],
    [`https://youtu.be/${ID}?si=xyz&t=12s`, 12],
    [`https://www.youtube.com/shorts/${ID}`, 0],
    [`https://www.youtube.com/live/${ID}?feature=share`, 0],
    [`https://www.youtube-nocookie.com/embed/${ID}?start=33`, 33],
    [`https://music.youtube.com/watch?v=${ID}`, 0],
    [`  ${ID} `, 0],
  ])("reads %s", (link, start) => {
    expect(readYouTubeLink(link)).toEqual({ id: ID, start });
  });

  it.each([
    "",
    "hello",
    "https://vimeo.com/12345",
    "https://www.youtube.com/",
    "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/@channel",
    `https://youtube.com.evil.example/watch?v=${ID}`,
    `javascript:alert("${ID}")`,
  ])("refuses %s", (link) => {
    expect(readYouTubeLink(link)).toBeNull();
  });
});

describe("readStart", () => {
  it.each([
    ["90", 90],
    ["1h2m3s", 3723],
    ["2m", 120],
    ["", 0],
    [null, 0],
    ["soon", 0],
    ["-5", 0],
  ])("reads %s as %d seconds", (text, seconds) => {
    expect(readStart(text)).toBe(seconds);
  });
});
