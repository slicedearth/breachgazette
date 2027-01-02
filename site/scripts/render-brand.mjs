import sharp from "sharp";

const publicRoot = new URL("../public/", import.meta.url);

const mark = await sharp(new URL("pressmark.svg", publicRoot).pathname, { density: 480 })
  .png()
  .toBuffer();

for (const [name, size] of [
  ["favicon-32.png", 32],
  ["apple-touch-icon.png", 180],
  ["brand-mark-512.png", 512],
]) {
  await sharp(mark)
    .resize(size, size)
    .flatten({ background: "#faf9f5" })
    .png()
    .toFile(new URL(name, publicRoot).pathname);
}
const card = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <path fill="#faf9f5" d="M0 0h1200v630H0z"/>
  <path fill="#22241f" d="M0 0h1200v12H0zM58 170h1084v2H58zM58 178h1084v1H58zM58 557h1084v2H58z"/>
  <image x="50" y="30" width="130" height="130" href="data:image/png;base64,${mark.toString("base64")}"/>
  <g fill="#22241f" font-family="Georgia, serif">
    <text x="188" y="116" font-size="64" font-weight="700" letter-spacing="-4">Breach <tspan font-style="italic">Gazette</tspan></text>
    <text x="62" y="302" font-size="76" font-weight="700" letter-spacing="-3">Public breach notices</text>
    <text x="62" y="387" font-size="76" font-weight="700" letter-spacing="-3">and <tspan fill="#a33b25" font-weight="400" font-style="italic">regulatory actions</tspan></text>
  </g>
  <g font-family="Arial, sans-serif" fill="#5d625b">
    <text x="65" y="224" font-size="16" letter-spacing="3">THE PUBLIC RECORD</text>
    <text x="65" y="463" font-size="24">Search the register by organisation, jurisdiction or date.</text>
    <text x="65" y="598" font-size="17">NOTIFICATIONS / STATISTICS / REGULATOR ACTIONS</text>
    <text x="1138" y="598" text-anchor="end" font-size="17">breachgazette.netlify.app</text>
  </g>
  <image x="895" y="215" width="250" height="250" href="data:image/png;base64,${mark.toString("base64")}"/>
</svg>`;
await sharp(Buffer.from(card)).png().toFile(new URL("og-card.png", publicRoot).pathname);
console.log("Rendered the press mark, touch icon and social card.");
