"use client";

import { useEffect, useState } from "react";
import { ExternalLink, LoaderCircle, MessageCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useI18n } from "./locale-provider";

type Props = {
  connected: boolean;
  displayName: string | null;
  messagingEnabled: boolean;
  friendStatus: "unknown" | "friend" | "not_friend" | "blocked";
  officialAccountUrl?: string;
};

export function LineSettings({ connected, displayName, messagingEnabled, friendStatus, officialAccountUrl }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  const [enabled, setEnabled] = useState(messagingEnabled);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [code, setCode] = useState<{ value: string; expiresAt: number } | null>(null);

  // While a code is showing, refresh the page every few seconds so it flips to
  // "linked" as soon as the webhook receives the code from LINE.
  useEffect(() => {
    if (connected || !code) return;
    const timer = window.setInterval(() => {
      if (Date.now() > code.expiresAt) setCode(null);
      else router.refresh();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [code, connected, router]);

  async function requestCode() {
    setBusy(true);
    setMessage("");
    const response = await fetch("/api/line/link-code", { method: "POST" });
    const body = (await response.json().catch(() => ({}))) as { code?: string; expiresAt?: string };
    if (response.ok && body.code && body.expiresAt) setCode({ value: body.code, expiresAt: Date.parse(body.expiresAt) });
    else setMessage(t("line.codeFailed"));
    setBusy(false);
  }

  async function save(nextEnabled: boolean) {
    setBusy(true);
    setMessage("");
    const response = await fetch("/api/line/preferences", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: nextEnabled }),
    });
    if (response.ok) {
      setEnabled(nextEnabled);
      setMessage(nextEnabled ? t("line.enabledSuccess") : t("line.disabledSuccess"));
    } else {
      setMessage(t("line.saveFailed"));
    }
    setBusy(false);
  }

  async function sendTest() {
    setBusy(true);
    setMessage("");
    const response = await fetch("/api/line/test", { method: "POST" });
    setMessage(response.ok ? t("line.testSuccess") : t("line.testFailed"));
    setBusy(false);
  }

  async function unlink() {
    setBusy(true);
    setMessage("");
    const response = await fetch("/api/line/link-code", { method: "DELETE" });
    setBusy(false);
    if (response.ok) {
      setCode(null);
      setMessage(t("line.unlinked"));
      router.refresh();
    } else {
      setMessage(t("line.saveFailed"));
    }
  }

  const addFriend = officialAccountUrl && (
    <a className="btn-secondary w-full" href={officialAccountUrl} target="_blank" rel="noopener noreferrer">
      {t("line.addFriend")}<ExternalLink size={16} />
    </a>
  );

  return (
    <section className="card p-6">
      <h2 className="flex items-center gap-2 text-2xl"><MessageCircle size={22} />{t("line.settingsTitle")}</h2>
      <p className="mt-2 text-sm leading-6 text-[#64756d]">{t("line.settingsCopy")}</p>
      {!connected ? (
        <div className="mt-4 space-y-3">
          {code ? (
            <div className="rounded-xl border border-[#dfe5de] p-4">
              <p className="text-sm">{t("line.codeInstructions")}</p>
              <p className="mt-3 select-all text-center font-mono text-3xl font-bold tracking-widest" aria-live="polite">{code.value}</p>
              <p className="mt-3 flex items-center justify-center gap-2 text-xs text-[#64756d]">
                <LoaderCircle className="animate-spin" size={14} />{t("line.codeWaiting")}
              </p>
            </div>
          ) : (
            <button className="btn-primary w-full" disabled={busy} onClick={requestCode}>
              {busy && <LoaderCircle className="animate-spin" size={18} />}{t("line.getCode")}
            </button>
          )}
          {addFriend}
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="rounded-xl border border-[#dfe5de] p-4">
            <p className="text-sm font-bold">{displayName || t("line.connectedAccount")}</p>
            <p className="mt-1 text-xs text-[#64756d]">{friendStatus === "friend" ? t("line.friendReady") : t("line.friendRequired")}</p>
          </div>
          {friendStatus !== "friend" && addFriend}
          <div className="flex flex-col gap-2 sm:flex-row">
            <button className="btn-primary flex-1" disabled={busy || friendStatus !== "friend"} onClick={() => save(!enabled)}>{busy && <LoaderCircle className="animate-spin" size={18} />}{enabled ? t("line.disableMessages") : t("line.enableMessages")}</button>
            <button className="btn-secondary flex-1" disabled={busy || friendStatus !== "friend"} onClick={sendTest}>{t("line.sendTest")}</button>
          </div>
          <button className="text-sm font-bold text-[#64756d] underline" disabled={busy} onClick={unlink}>{t("line.unlink")}</button>
        </div>
      )}
      {message && <p className="mt-3 rounded-xl bg-[#edf3ea] p-3 text-sm" role="status">{message}</p>}
    </section>
  );
}
