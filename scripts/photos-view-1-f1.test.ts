/**
 * PHOTOS-VIEW-1 F1: a photo removed (or moved) while another one is uploading must not come back when the upload ends. Runs
 * the real uploader component with stand-in hooks (there is no DOM here) and an upload that ends when the test says so. The
 * stand-in answers both fetch and XMLHttpRequest, so the same test also runs, and fails, on the code before this fix.
 */
import assert from "node:assert/strict";
import test from "node:test";
import VendorImageUploader from "../components/vendor-image-uploader";
import { mount, settle } from "./mount-component";

(globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 0;

/** Uploads in the order they were started; each ends when the test calls its function. */
const running: ((url: string) => void)[] = [];
(globalThis as { fetch?: unknown }).fetch = () => new Promise((resolve) => { running.push((url) => resolve({ ok: true, status: 201, json: async () => ({ asset: { url } }) })); });
(globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = class {
  upload = {}; status = 0; responseText = ""; onload?: () => void;
  open() {} abort() {}
  send() { running.push((url) => { this.status = 201; this.responseText = JSON.stringify({ asset: { url } }); this.onload?.(); }); }
};

function uploader() {
  running.length = 0;
  let sent: string[] | null = null;
  const page = mount(VendorImageUploader, { storeId: "s", initialUrls: ["/1.jpg", "/2.jpg", "/3.jpg"], onChange: (urls: string[]) => { sent = urls; } });
  const card = (url: string) => page.all().find((item) => typeof item.type === "function" && item.props.url === url && item.props.onRemove)!;
  return {
    card,
    /** What the form would save. */
    saved: () => String(page.all().find((item) => item.type === "input" && item.props.type === "hidden")!.props.value).split("\n"),
    reported: () => sent,
    choose: async (name: string) => { page.all().find((item) => item.type === "input" && item.props.type === "file")!.props.onChange({ target: { files: [new File(["x"], name, { type: "image/jpeg" })], value: "" } }); await settle(); },
  };
}

test("F1: a photo removed while another one is uploading stays removed", async () => {
  const page = uploader();
  await page.choose("new.jpg");
  assert.equal(running.length, 1, "uploading");
  page.card("/2.jpg").props.onRemove();
  assert.deepEqual(page.saved(), ["/1.jpg", "/3.jpg"]);
  running[0]("/new.jpg");
  await settle();
  assert.deepEqual(page.saved(), ["/1.jpg", "/3.jpg", "/new.jpg"]);
  assert.deepEqual(page.reported(), ["/1.jpg", "/3.jpg", "/new.jpg"], "the form around it hears the same list");
});

test("F1: a photo moved while another one is uploading keeps its new place", async () => {
  const page = uploader();
  await page.choose("new.jpg");
  page.card("/3.jpg").props.onMove(-1);
  running[0]("/new.jpg");
  await settle();
  assert.deepEqual(page.saved(), ["/1.jpg", "/3.jpg", "/2.jpg", "/new.jpg"]);
});

test("the buttons of a card are on during an upload (the stage A workaround is gone)", async () => {
  const page = uploader();
  await page.choose("new.jpg");
  assert.notEqual(page.card("/2.jpg").props.busy, true);
  running[0]("/new.jpg");
  await settle();
});
