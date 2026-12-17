export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function guestPage(input: { title: string; heading: string; lede: string }): string {
  const title = escapeHtml(input.title);
  const heading = escapeHtml(input.heading);
  const lede = escapeHtml(input.lede);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex" />
  <title>${title}</title>
  <style>
    :root { color-scheme: light; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f3efe4; color: #1b1914; font-family: Georgia, "Iowan Old Style", serif; }
    main { width: min(34rem, calc(100% - 2rem)); background: #fffdf8; border: 1px solid #e3d9c6; border-radius: 18px; padding: 2rem 1.6rem; box-shadow: 0 20px 50px rgba(60, 40, 10, 0.08); }
    p.kicker { margin: 0 0 0.6rem; letter-spacing: 0.14em; text-transform: uppercase; font-family: "Avenir Next", "Segoe UI", sans-serif; font-size: 0.72rem; color: #1e4a38; }
    h1 { margin: 0 0 0.8rem; font-weight: 560; font-size: 1.8rem; line-height: 1.2; }
    p { margin: 0; line-height: 1.5; font-family: "Avenir Next", "Segoe UI", sans-serif; color: #3d3830; }
  </style>
</head>
<body>
  <main>
    <p class="kicker">Cash App / Bitcoin / Stablecoins</p>
    <h1>${heading}</h1>
    <p>${lede}</p>
  </main>
</body>
</html>`;
}

export function htmlResponse(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
    },
  });
}
