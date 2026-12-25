/**
 * The worker of the push messages of the console, served as the static file it is.
 *
 * It listens to two events and does nothing else. The push: the browser hands the payload
 * decrypted here, and the worker reads the contract of `packages/shared/src/push.ts` by hand: a
 * kind first (`turn_ended`, `waiting`, `schedule_failed`), never the state alone, the title of
 * the session or of the task beside it. The words are the ones of the phone (`fr` when its
 * language starts with fr, else English). The tap on the notification: a page of the console
 * already open at that address is focused, or one is opened, at the session the payload pointed
 * at, on the layout of the phone.
 *
 * It asks nothing, sends nothing, holds no key: no fetch, no import, no storage.
 */

"use strict";

var ICON = "/icon-192.png";

var WORDS = {
  fr: {
    turnEndedDone: "Session terminée",
    turnEndedError: "Session en échec",
    waiting: "Une décision t'attend",
    scheduleFailed: "Tâche planifiée en échec",
    testTitle: "ThinnyTT",
    testBody: "Essai : les notifications arrivent jusqu'ici.",
    genericTitle: "ThinnyTT",
    genericBody: "Ouvre la console pour voir ce qui se passe."
  },
  en: {
    turnEndedDone: "Session finished",
    turnEndedError: "Session failed",
    waiting: "A decision is waiting for you",
    scheduleFailed: "Scheduled task failed",
    testTitle: "ThinnyTT",
    testBody: "Test: the notifications reach this phone.",
    genericTitle: "ThinnyTT",
    genericBody: "Open the console to see what is happening."
  }
};

function words() {
  var language = ((self.navigator && self.navigator.language) || "").toLowerCase();
  return language.indexOf("fr") === 0 ? WORDS.fr : WORDS.en;
}

/** The line a read payload says: the kind decides, never the state alone. Null when it is not one of the kinds of the daemon. */
function lineFor(payload, say) {
  if (payload.type === "turn_ended") {
    return payload.state === "error" ? say.turnEndedError : say.turnEndedDone;
  }
  if (payload.type === "waiting") return say.waiting;
  if (payload.type === "schedule_failed") return say.scheduleFailed;
  return null;
}

/** The address a tap opens: the session the payload pointed at, on the layout of the phone. */
function urlFor(payload) {
  if (payload && typeof payload.sessionId === "string" && payload.sessionId.length > 0) {
    return "/?session=" + encodeURIComponent(payload.sessionId);
  }
  return "/";
}

function showNotification(payload) {
  var say = words();
  var readable = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
  var line = readable ? lineFor(readable, say) : null;
  if (line) {
    return self.registration.showNotification(line, {
      body: typeof readable.title === "string" && readable.title.length > 0 ? readable.title : say.genericBody,
      icon: ICON,
      // Two pushes for the same subject replace each other instead of stacking.
      tag: String(readable.sessionId || readable.scheduleId || readable.type),
      data: { url: urlFor(readable) }
    });
  }
  if (readable && readable.type === "test") {
    // The test the Mac sends: it carries no session, it says the line works.
    return self.registration.showNotification(say.testTitle, {
      body: say.testBody,
      icon: ICON,
      tag: "test",
      data: { url: "/" }
    });
  }
  // A payload that could not be read still says something, and it says nothing of the work.
  return self.registration.showNotification(say.genericTitle, {
    body: say.genericBody,
    icon: ICON,
    tag: "thinnytt",
    data: { url: "/" }
  });
}

self.addEventListener("push", function (event) {
  var payload = null;
  try {
    payload = event.data ? event.data.json() : null;
  } catch (broken) {
    payload = null;
  }
  event.waitUntil(showNotification(payload));
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var data = event.notification.data && typeof event.notification.data === "object" ? event.notification.data : {};
  var target;
  try {
    target = new URL(data.url || "/", self.location.origin).toString();
  } catch (broken) {
    target = new URL("/", self.location.origin).toString();
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i += 1) {
        if (list[i].url === target) return list[i].focus();
      }
      return self.clients.openWindow(target);
    })
  );
});
