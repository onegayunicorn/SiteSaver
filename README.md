# SiteSaver Website Archive

SiteSaver is a browser-based website capture dashboard with local archive tools, an optional on-device text model, public-resource inspection, and a PackageForge handoff scraper.

## Included tools

- **Website capture:** creates a bounded offline HTML reader from up to 15 same-origin pages that the browser can access. Site CORS rules apply; this is not a complete mirror of page assets.
- **Capture tools:** page capture, same-site crawl, saved include/exclude URL-text rules, offline archive preview, browser print/save-to-PDF, and a PNG rendering of captured text are available. The PNG is not a screenshot of the live website; asset checkboxes save preferences but are not downloaded into this text archive.
- **Offline AI:** offers optional browser-cached text models. Model downloads are large and require a compatible browser and available storage.
- **Runtime asset inspection:** fetches public resources when browser CORS allows and exports readable results.
- **PackageForge Scraper:** extracts metadata and readable content from an authorized page and exports a handoff manifest. A trusted same-origin proxy can be configured, but must be hardened server-side.
- **Developer Lab:** includes two browser-local terminal simulations, a capability report download, and a live public-repository metadata check. These consoles do not execute operating-system commands.
- **Publish & Inspect:** supports explicit GitHub file commits and a dashboard smoke audit when configured with a suitable token.

## Sovereign Mirror Pipeline repository

Repository: <https://github.com/onegayunicorn/sovereign-mirror-pipeline-frontend>

The public repository root was inspected on 2026-12-08. It contained `.gitattributes`, `LICENSE`, and a short `README.md`; it did not expose frontend source files to embed. SiteSaver therefore integrates the repository as a linked, live-inspectable project reference rather than claiming to vendor or run its source. The Developer Lab's refresh control queries the public GitHub repository metadata API.

## Important limitations

- A web page cannot access a host shell, install Node.js packages, or compile/sign APKs with Android SDK/NDK tools.
- Browser fetches cannot bypass CORS. The optional proxy must be a separately deployed, same-origin route that blocks private destinations, revalidates redirects, applies strict allowlists, and enforces time/size limits.
- Local terminal commands are deliberately simulated and limited to browser-safe status/help/report actions.
- Browser storage, cache retention, device APIs, clipboard, downloads, and model support vary by browser and user settings.

## Audit and test

Open **Publish & Inspect → Run dashboard audit** to check the page structure, unique IDs, labels, view navigation, required controls, app/module links, and URL safety checks. In Developer Lab, test `help`, `status`, `device`, `repo`, `report`, and `clear`; refresh repository metadata to verify the live API path. Network-dependent checks require browser access to GitHub and any target site.

The dashboard is a single-page browser app. Serve it from HTTPS (or localhost) for the best support for modules, storage, service workers, and install features.
