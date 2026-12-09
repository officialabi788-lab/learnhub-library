# LearnHub — E-Learning and E-Book Library

This public repository hosts the student-facing LearnHub website and public learning media. The existing Telegram chatbot source remains in its separate private repository.

## GitHub Pages

1. In this repository, open Settings → Pages.
2. Set Build and deployment → Source to **GitHub Actions**.
3. Add the repository Actions secret named `FIREBASE_CONFIG` (JSON from Firebase Console → Project settings → Your apps → Web app).
4. The included workflow deploys the site on pushes to `main` and manual runs.

The workflow validates the Firebase configuration and JavaScript modules before deployment. It safely skips deployment until `FIREBASE_CONFIG` is configured.

## Render environment variables

In the existing Render service running the Telegram bot, keep the existing `BOT_TOKEN` and add:

- `ADMIN_TELEGRAM_ID`: numeric Telegram user ID authorized to upload.
- `GH_TOKEN`: fine-grained GitHub PAT with Contents read/write permission for this public repository.
- `GITHUB_REPOSITORY`: `officialabi788-lab/learnhub-library` (or the actual owner/repository name).
- `GITHUB_BRANCH`: `main`.

Do not start another Telegram getUpdates poller with the same bot token. Upload processing is integrated into the existing bot process.

## Firebase setup

1. Create or select a Firebase project.
2. Authentication → Sign-in method → enable Email/Password.
3. Firestore Database → create a database.
4. Publish the rules from `firestore.rules` in Firestore Database → Rules.
5. Add the GitHub Pages domain to Authentication → Settings → Authorized domains.

The Firebase web configuration is public client configuration. Never put a service-account private key in the website or GitHub Actions secret.

## Telegram media uploads

Send the bot an MP4 video or PDF document with this exact caption:

`Title | Category | Description`

Only the configured administrator Telegram user ID can upload. The existing Render bot receives the update, downloads the file, uploads it to a GitHub Release in this public repository, and updates `data/library.json`. The library update triggers the Pages workflow.

**Telegram limitation:** Telegram Bot API getFile downloads are limited to 20 MB. Larger files are rejected by the bot; the larger GitHub Release asset limit does not bypass Telegram's download limit.

## Student experience and certificates

- Email/password student registration and sign-in.
- Progress stored in Firestore under `users/{uid}/progress/{itemId}`.
- Video certificate unlocks at 95% playback or the ended event.
- E-book certificate unlocks when the student marks it finished.
- jsPDF creates a downloadable PDF certificate; its verification ID is stored in Firestore.

Certificates are client-issued completion acknowledgements. Since completion is recorded by the browser, they are not proctored or fraud-proof credentials. A tamper-resistant credential requires a secured backend.

## Firestore rules

Publish the supplied `firestore.rules` manually in Firebase Console. Review rules before changing them; they protect student progress and certificate records.
