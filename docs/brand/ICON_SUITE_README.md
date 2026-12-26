# Lector icon suite

Brand colour: `#395fa2`  
Primary mark: transparent `Le` monogram, based on the approved artwork.

## Contents

- `favicon.svg` — scalable vector favicon.
- `favicon.ico` — multi-resolution ICO (16, 32, 48, 64 px).
- `icons/favicon-16x16.png`, `favicon-32x32.png`, `favicon-48x48.png`, `favicon-96x96.png` — transparent browser favicons.
- `icons/apple-touch-icon.png` — 180×180 iOS home-screen icon on white. Apple touch icons are conventionally opaque; the source/master logo remains transparent.
- `icons/android-chrome-192x192.png`, `android-chrome-512x512.png` — transparent general-purpose PWA icons.
- `icons/android-chrome-maskable-192x192.png`, `android-chrome-maskable-512x512.png` — opaque white-backed maskable PWA variants with safe padding.
- `icons/mstile-150x150.png`, `browserconfig.xml` — legacy Windows tile support.
- `icons/safari-pinned-tab.svg` — one-colour Safari pinned-tab asset.
- `og-image.png` — 1200×630 Open Graph / X (Twitter) share image; not an app icon.
- `site.webmanifest` — PWA manifest.
- `metadata-head-snippet.html` — copy-ready metadata snippet with placeholders.
- `INTEGRATION_PROMPT.md` — exact instruction prompt for a coding agent.
- `source/lector-master-1024.png`, `lector-master-2048.png` — transparent high-resolution masters.

## Recommended deployment layout

Copy the package contents into the web app's public root so the deployed URLs are:

- `/favicon.svg`
- `/favicon.ico`
- `/site.webmanifest`
- `/browserconfig.xml`
- `/og-image.png`
- `/icons/...`

Use `metadata-head-snippet.html` in the global document head. Replace `YOUR_DOMAIN` and the title/description placeholders with the actual production values.

## Important notes

- Standard logo PNGs are transparent and use the exact RGB brand colour `#395fa2` on their non-transparent pixels.
- The Apple touch icon and maskable Android/PWA icons use a white background because those platforms expect a composed tile / opaque safe area. The supplied primary master remains transparent.
- `og-image.png` is for social previews, not a favicon. It is 1200×630 and uses a white background for reliable display across platforms.
- This suite contains icon and social metadata assets; it does not replace page titles, descriptions, canonical URLs, robots directives, or structured data.
