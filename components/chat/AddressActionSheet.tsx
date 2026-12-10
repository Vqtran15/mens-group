"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AppleLogo, Check, Copy, GoogleLogo, MapPin } from "@phosphor-icons/react";

// Opened by tapping an address detected in a chat message (see
// linkifyText's onAddressTap). Map links are plain <a target="_blank">: on
// iOS, maps.apple.com hands off to the Maps app, and the google.com/maps
// "search" URL opens the Google Maps app when it's installed (otherwise
// the website) - no app-specific URL schemes needed.
export function AddressActionSheet({ address, onClose }: { address: string | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);

  // Every way out resets "Copied" so the next address opens fresh.
  function close() {
    setCopied(false);
    onClose();
  }

  async function handleCopy() {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      // Older iOS/insecure contexts can reject clipboard.writeText - fall
      // back to the legacy selection-based copy.
      const el = document.createElement("textarea");
      el.value = address;
      el.setAttribute("readonly", "");
      el.style.position = "fixed";
      el.style.opacity = "0";
      document.body.appendChild(el);
      el.select();
      document.execCommand("copy");
      el.remove();
    }
    setCopied(true);
    setTimeout(close, 700);
  }

  const query = address ? encodeURIComponent(address) : "";
  const itemClass =
    "flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-secondary transition-colors hover:bg-surface-muted";

  return (
    <AnimatePresence>
      {address && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-30 bg-black/30"
            onClick={close}
          />
          <motion.div
            role="dialog"
            aria-label="Address options"
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 30 }}
            transition={{ type: "spring", stiffness: 400, damping: 35 }}
            className="fixed inset-x-0 bottom-0 z-40 mx-auto max-w-2xl rounded-t-2xl border-t border-border bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-xl"
          >
            <div className="flex items-start gap-2 px-3 pb-2 pt-1 text-sm text-muted">
              <MapPin size={16} className="mt-0.5 shrink-0" />
              <p className="break-words">{address}</p>
            </div>
            <div className="space-y-1 border-t border-border/60 pt-1">
              <a
                href={`https://maps.apple.com/?q=${query}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={close}
                className={itemClass}
              >
                <AppleLogo size={18} /> Open in Apple Maps
              </a>
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${query}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={close}
                className={itemClass}
              >
                <GoogleLogo size={18} /> Open in Google Maps
              </a>
              <button type="button" onClick={handleCopy} className={itemClass}>
                {copied ? <Check size={18} className="text-primary" /> : <Copy size={18} />}
                {copied ? "Copied" : "Copy address"}
              </button>
              <button
                type="button"
                onClick={close}
                className="flex w-full items-center justify-center rounded-xl px-3 py-2.5 font-medium text-muted transition-colors hover:bg-surface-muted"
              >
                Cancel
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
