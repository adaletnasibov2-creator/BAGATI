/*
 * PUSH-1: BAGATI service worker. ONLY shows seller push notifications and opens the right seller page on a click.
 * No fetch handler, no caching, no offline logic: every page and file still comes from the network as before.
 * Served with Cache-Control: no-cache (next.config.ts), scope "/".
 * The payload is { title, body, url, tag } from lib/seller-push.ts. The url is used only when it is one of the
 * allow-listed seller paths below; anything else opens /vendor.
 */
"use strict";

var SAFE_PATH = /^\/vendor\/[A-Za-z0-9_-]{1,64}\/(?:orders|messages\/[A-Za-z0-9_-]{1,64})$/;
var ICON = "/images/pwa/icon-192.png";

function safePath(value) {
  return typeof value === "string" && SAFE_PATH.test(value) ? value : "/vendor";
}

function text(value, max, fallback) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : fallback;
}

self.addEventListener("push", function (event) {
  var data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  var title = text(data.title, 80, "BAGATI");
  var options = {
    body: text(data.body, 160, ""),
    tag: text(data.tag, 200, "bagati"),
    icon: ICON,
    data: { url: safePath(data.url) },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var path = safePath(event.notification.data && event.notification.data.url);
  var target = new URL(path, self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (windows) {
    for (var i = 0; i < windows.length; i += 1) {
      var client = windows[i];
      if (client.url === target && "focus" in client) return client.focus();
    }
    return self.clients.openWindow(target);
  }));
});
