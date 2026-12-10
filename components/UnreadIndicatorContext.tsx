"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { getCurrentMembership } from "@/lib/supabase/current-membership";

interface UnreadState {
  chatUnread: boolean;
  markChatSeen: () => void;
  // ChatView calls this on mount/unmount. This provider has its own
  // realtime subscription to chat_messages (see below) independent of
  // ChatView's - without this flag, a message arriving while chat is
  // already open races ChatView's own markChatSeen() against this
  // provider's INSERT handler, and whichever runs last wins. Since there's
  // no ordering guarantee between two independent subscriptions reacting
  // to the same event, the badge could stay lit even while you're looking
  // right at the message. Gating this provider's own unread-setting logic
  // on "is chat currently open" removes the race instead of trying to win it.
  setChatOpen: (open: boolean) => void;
}

const UnreadContext = createContext<UnreadState | null>(null);

// Exported so ChatView can read the pre-visit value itself (to find the
// first unread message) before markChatSeen() below overwrites it.
export function chatSeenKey(groupId: string) {
  return `chat-last-seen-${groupId}`;
}

function isNewerThanStored(candidate: string, storedKey: string): boolean {
  const stored = localStorage.getItem(storedKey);
  if (!stored) return true;
  return new Date(candidate).getTime() > new Date(stored).getTime();
}

// Sets/clears the home-screen icon badge directly. Called explicitly (not
// only from a chatUnread effect) because the service worker can set the
// badge while the app is backgrounded without React state ever changing -
// e.g. chatUnread is already false, you open chat, markChatSeen() sets it
// to false again, React bails out as a no-op, and an effect keyed on
// chatUnread never runs to clear what the service worker set.
function applyAppBadge(unread: boolean) {
  if (typeof navigator === "undefined" || !("setAppBadge" in navigator)) return;
  if (unread) {
    navigator.setAppBadge(1).catch(() => {});
  } else {
    navigator.clearAppBadge().catch(() => {});
  }
}

// Removes chat notifications still sitting in Notification Center once
// chat has actually been viewed, so they don't linger after being read.
// Best-effort: getNotifications isn't available everywhere.
function closeChatNotifications() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker
    .getRegistration()
    .then((registration) => registration?.getNotifications())
    .then((notifications) => {
      for (const n of notifications ?? []) {
        if ((n.data as { url?: string } | null)?.url === "/chat") n.close();
      }
    })
    .catch(() => {});
}

// "Seen" state lives in localStorage (per-device, not synced across a
// member's devices) rather than a DB column - avoids a schema change for
// what's otherwise a purely cosmetic nav badge.
export function UnreadIndicatorProvider({ children }: { children: React.ReactNode }) {
  const [chatUnread, setChatUnread] = useState(false);
  const groupIdRef = useRef<string | null>(null);
  const userIdRef = useRef<string | null>(null);
  const chatOpenRef = useRef(false);

  // useCallback so these have a stable identity - ChatView depends on
  // setChatOpen in a mount/unmount-only effect, and a fresh function
  // reference on every provider render would otherwise fire that effect's
  // cleanup/setup on every unrelated re-render too.
  const markChatSeen = useCallback(() => {
    // Only counts as "seen" when the app is actually on screen. ChatView
    // calls this whenever a new message lands, and a backgrounded app left
    // on the chat screen keeps receiving realtime messages for a while -
    // without this guard it would mark them read (and clear the badge and
    // close the notification) before you ever looked. Returning to the
    // foreground calls this again (see handleVisible) once it's visible.
    if (document.visibilityState !== "visible") return;
    if (groupIdRef.current) {
      localStorage.setItem(chatSeenKey(groupIdRef.current), new Date().toISOString());
    }
    setChatUnread(false);
    // Explicit, not left to the chatUnread effect - see applyAppBadge.
    applyAppBadge(false);
    closeChatNotifications();
  }, []);

  useEffect(() => {
    const supabase = createClient();
    let chatChannel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    // Recomputes unread from the newest message and applies the badge
    // explicitly. Run at startup and again whenever the app returns to the
    // foreground: the realtime socket drops while backgrounded, so messages
    // that arrived meanwhile never reached the INSERT handler below.
    async function refreshFromLatestMessage() {
      const groupId = groupIdRef.current;
      const userId = userIdRef.current;
      if (!groupId || !userId) return;

      const { data: latestMessage } = await supabase
        .from("chat_messages")
        .select("created_at, created_by")
        .eq("group_id", groupId)
        .is("archived_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (cancelled) return;

      // If chat is already open by the time this resolves, ChatView's own
      // markChatSeen() owns the "seen" state instead - deferring to it here
      // (rather than also computing our own answer) is what avoids the
      // race described above.
      if (chatOpenRef.current) return;
      const unread =
        !!latestMessage &&
        latestMessage.created_by !== userId &&
        isNewerThanStored(latestMessage.created_at, chatSeenKey(groupId));
      setChatUnread(unread);
      applyAppBadge(unread);
    }

    // Returning to the app while it's still on the chat screen doesn't
    // remount ChatView or necessarily change its message count, so nothing
    // there would mark chat seen again - handle it here instead.
    function handleVisible() {
      if (document.visibilityState !== "visible") return;
      if (chatOpenRef.current) {
        markChatSeen();
      } else {
        refreshFromLatestMessage();
      }
    }

    async function init() {
      const membership = await getCurrentMembership(supabase);
      if (!membership || cancelled) return;
      groupIdRef.current = membership.groupId;
      userIdRef.current = membership.userId;

      await refreshFromLatestMessage();

      chatChannel = supabase
        .channel("unread_chat_messages")
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "chat_messages" },
          (payload) => {
            const row = payload.new as { group_id: string; created_by: string };
            if (
              row.group_id === groupIdRef.current &&
              row.created_by !== userIdRef.current &&
              // Chat open but the app backgrounded still counts as unread -
              // nobody is looking at it, and markChatSeen() above now
              // declines to mark it seen until the app is visible again.
              (!chatOpenRef.current || document.visibilityState !== "visible")
            ) {
              setChatUnread(true);
            }
          }
        )
        .subscribe();
    }

    init();
    document.addEventListener("visibilitychange", handleVisible);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisible);
      if (chatChannel) supabase.removeChannel(chatChannel);
    };
    // markChatSeen is stable (useCallback with no deps), so this still
    // runs once on mount.
  }, [markChatSeen]);

  // Mirrors chatUnread onto the home-screen app icon badge (iOS/Android PWA
  // installs). Feature-detected - most desktop browsers don't support the
  // Badging API and this is a no-op there. This also covers clearing the
  // badge that the service worker's push handler may have set while the app
  // was closed, since this effect re-evaluates as soon as the app is opened.
  // Both calls can reject (e.g. not installed as a home-screen app) - not
  // fatal, so swallow it instead of an unhandled rejection.
  useEffect(() => {
    applyAppBadge(chatUnread);
  }, [chatUnread]);

  const setChatOpen = useCallback((open: boolean) => {
    chatOpenRef.current = open;
  }, []);

  return (
    <UnreadContext.Provider value={{ chatUnread, markChatSeen, setChatOpen }}>
      {children}
    </UnreadContext.Provider>
  );
}

export function useUnreadIndicator() {
  const ctx = useContext(UnreadContext);
  if (!ctx) throw new Error("useUnreadIndicator must be used within UnreadIndicatorProvider");
  return ctx;
}
