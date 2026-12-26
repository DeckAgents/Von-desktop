"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

function CallbackContent() {
  const searchParams = useSearchParams();
  const [status, setStatus] = useState("processing");

  useEffect(() => {
    const code = searchParams.get("code");
    const token = searchParams.get("token");
    const state = searchParams.get("state");
    const error = searchParams.get("error");
    const errorDescription = searchParams.get("error_description");

    const callbackData = {
      code,
      token,
      state,
      error,
      errorDescription,
      fullUrl: window.location.href,
    };

    const expectedOrigins = [window.location.origin, "http://localhost:1455"];

    if (window.opener) {
      for (const origin of expectedOrigins) {
        try {
          window.opener.postMessage({ type: "oauth_callback", data: callbackData }, origin);
        } catch {
          /* ignore */
        }
      }
    }

    try {
      const channel = new BroadcastChannel("oauth_callback");
      channel.postMessage(callbackData);
      channel.close();
    } catch {
      /* ignore */
    }

    try {
      localStorage.setItem(
        "oauth_callback",
        JSON.stringify({ ...callbackData, timestamp: Date.now() }),
      );
    } catch {
      /* ignore */
    }

    if (error) {
      setTimeout(() => setStatus("error"), 0);
      return;
    }

    if (!(code || token)) {
      setTimeout(() => setStatus("manual"), 0);
      return;
    }

    setStatus("success");
    setTimeout(() => {
      window.close();
      setTimeout(() => setStatus("done"), 500);
    }, 1500);
  }, [searchParams]);

  const wrapper = {
    minHeight: "100vh",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontFamily: "system-ui, sans-serif",
    padding: "2rem",
    textAlign: "center",
  };

  return (
    <main style={wrapper}>
      <div>
        {status === "processing" && (
          <>
            <h1>Processing…</h1>
            <p>Please wait while we complete the authorization.</p>
          </>
        )}
        {(status === "success" || status === "done") && (
          <>
            <h1>Authorization Successful</h1>
            <p>
              {status === "success"
                ? "This window will close automatically…"
                : "You can close this tab now."}
            </p>
          </>
        )}
        {status === "error" && (
          <>
            <h1>Authorization Failed</h1>
            <p>
              {searchParams.get("error_description") ||
                searchParams.get("error") ||
                "The authorization was not completed."}
            </p>
          </>
        )}
        {status === "manual" && (
          <>
            <h1>Copy This URL</h1>
            <p>Copy the URL from the address bar and paste it into Von.</p>
            <code style={{ wordBreak: "break-all", fontSize: "12px" }}>
              {typeof window !== "undefined" ? window.location.href : ""}
            </code>
          </>
        )}
      </div>
    </main>
  );
}

export default function CallbackPage() {
  return (
    <Suspense fallback={<main style={{ padding: "2rem", fontFamily: "system-ui, sans-serif" }}>Loading…</main>}>
      <CallbackContent />
    </Suspense>
  );
}
