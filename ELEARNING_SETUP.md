# LearnHub — deployment and operations

## GitHub Pages

1. Open repository **Settings → Pages**.
2. Choose **GitHub Actions** as the build and deployment source.
3. In **Settings → Secrets and variables → Actions**, add the repository secret `FIREBASE_CONFIG`. Its value is the Firebase web-app configuration JSON from Firebase Console → Project settings → Your apps.
4. Run **Actions → LearnHub — Build and Deploy → Run workflow**, or push to `main` after configuration.

The deployment workflow validates the configuration, checks JavaScript syntax and JSON data, and deploys the repository root to Pages. The website can still display the public library if Firebase is not configured; account sync and verified certificates require Firebase.

## Firebase

1. Enable **Authentication → Email/Password**.
2. Create a Firestore database.
3. Add the GitHub Pages hostname to Authentication → Settings → Authorized domains.
4. After merging a release that changes `firestore.rules`, open Firestore → Rules, replace the rules with the exact contents of this repository file, and click **Publish**. GitHub Pages deployment does not publish Firestore rules automatically.

The Firebase web configuration is public client configuration. Never put a Firebase service-account private key or GitHub personal access token in website files.

## GitHub Actions secrets for Telegram uploads

Configure these repository Actions secrets:

- `TELEGRAM_BOT_TOKEN`: a newly regenerated BotFather token (the previous token was exposed in the public repository and must be revoked).
- `ADMIN_TELEGRAM_ID`: numeric Telegram user ID authorized to publish content.

The workflow uses the repository-scoped `GITHUB_TOKEN` automatically; grant the workflow Contents: write permission as defined in the workflow. No personal access token is required for the GitHub Actions uploader.

**Important polling constraint:** this workflow calls Telegram `getUpdates`. Do not run a second long-polling process using the same bot token at the same time. If the same token is already used by a Render bot poller, disable one polling process or move uploads to a webhook-based receiver before enabling this scheduled workflow.

## Publish a video or PDF

Send the Telegram bot an MP4 video or PDF document with caption:

`Title | Category | Description`

The sender must match `ADMIN_TELEGRAM_ID`. The worker uploads supported media to the repository's `media-library` GitHub Release and updates `data/library.json`. Telegram Bot API file downloads are limited to 20 MB for bots; larger files must be uploaded through a separate trusted upload path.

## Student progress and certificates

- Progress is saved locally first, so the interface remains usable offline.
- When Firebase is configured and the student is signed in, progress synchronizes to `users/{uid}/progress/{itemId}`.
- Video completion unlocks at 95% playback or when playback ends.
- E-book completion unlocks when the student marks it finished.
- Certificates are downloadable PDF files with a unique Firestore verification record. The rules allow certificate creation only for the signed-in user when that user's progress document is marked completed; issued records cannot be edited or deleted by clients.
- Completion is still client-reported (video playback tracking or the learner's e-book finish action). This is suitable for a learning-library completion certificate, not a tamper-proof or proctored qualification.

Certificates are browser-issued completion records, not proctored or tamper-proof qualifications. A secure credential requires server-side validation of completion.

## Telegram Mini App

Set the bot's Mini App URL to the deployed GitHub Pages URL. The app uses Telegram's supported WebApp SDK for ready/expand, theme colors and safe-area layout. The client does not trust `initDataUnsafe` as authentication; Firebase sign-in remains the account identity. Server-side Telegram initData validation is required before using Telegram identity for privileged actions.


## After a frontend update

The service worker cache is versioned with each cache-breaking release. If Telegram continues showing an older screen after deployment, close the Mini App fully and reopen it from the bot so the updated app shell and Firebase configuration are loaded.
