"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

export function PayQr({ path }: { path: string }) {
  const [url, setUrl] = useState("");
  const [src, setSrc] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const absolute = new URL(path, window.location.origin).toString();
    setUrl(absolute);
    void QRCode.toDataURL(absolute, { margin: 1, width: 280 }).then(setSrc);
  }, [path]);

  return (
    <div>
      {/* eslint-disable-next-line @next/next/no-img-element -- a generated data: URL has nothing for next/image to optimize */}
      {src ? <img className="qr" src={src} alt="QR code for the pay link" /> : null}
      <p className="snippet">{url}</p>
      <div className="actions">
        <a className="button" href={path}>Open pay link</a>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            void navigator.clipboard.writeText(url).then(() => setCopied(true));
          }}
        >
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
    </div>
  );
}
