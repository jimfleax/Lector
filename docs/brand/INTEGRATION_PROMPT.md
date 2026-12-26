# Exact integration prompt for your coding agent

Integrate the supplied Lector icon and metadata asset suite into this existing web application.

Treat the files in this package as the approved brand assets. Do not redraw, regenerate, recolour, crop, or otherwise alter the monogram. The brand colour is exactly `#395fa2`.

First inspect the repository and identify the actual framework, routing setup, public/static asset directory, document head entry point, and existing PWA configuration. Then copy the supplied files into the framework's public asset root while preserving the `/icons/...` paths used below. If the application uses a different public URL base, adjust every reference consistently and explain that adjustment.

Add the contents of `metadata-head-snippet.html` to the global document `<head>` (or the framework's equivalent root metadata configuration). Replace `YOUR_DOMAIN` with the production canonical origin. Replace the title and description placeholders with accurate app/page copy; do not invent product claims. Keep page-specific titles and descriptions page-specific where the framework supports route metadata. Do not add duplicate favicon, manifest, theme-colour, Open Graph, or Twitter tags; reconcile or replace existing duplicates.

Copy `site.webmanifest` to the public root unchanged unless the app's real start URL, scope, or deployment base path requires a documented adjustment. Copy `browserconfig.xml` to the public root. Ensure `favicon.ico`, `favicon.svg`, and `/icons/...` assets resolve with HTTP 200 in production.

Use the transparent PNG assets for normal browser/PWA icons. Use `apple-touch-icon.png` for iOS home-screen installation. Keep the separate `android-chrome-maskable-*.png` entries marked with purpose `maskable`; do not mark the normal transparent icons as maskable. Keep `og-image.png` as the 1200×630 social sharing image and use its absolute HTTPS URL in Open Graph and Twitter metadata.

Do not add unnecessary SEO tags, keyword meta tags, structured data, or a service worker solely because these assets exist. Preserve the app's existing SEO, canonical URL, robots, and structured-data configuration. Avoid changing unrelated code or dependencies.

After implementation, report the exact files changed and verify the built app serves the favicon, manifest, Apple touch icon, Android icons, maskable icons, browserconfig, and social preview at their expected URLs. Run the project's existing build and relevant tests. Fix any broken paths or duplicate metadata tags before finishing.
