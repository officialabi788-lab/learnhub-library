# LearnHub — E-learning, E-book Library and Certificates

This repository contains the student-facing GitHub Pages website and the trusted LearnHub API. The Telegram upload handler is integrated into the existing private `officialabi788-lab/telegram-ai-responder` bot through [the focused Telegram integration PR](https://github.com/officialabi788-lab/telegram-ai-responder/pull/4), so a second Telegram poller is not required.

## 1. Deploy the LearnHub API on Render

1. Open Render and choose **New → Blueprint**.
2. Connect `officialabi788-lab/learnhub-library`.
3. Select branch `feature/learnhub-production-upgrade` for the first deployment.
4. Render reads the root `render.yaml` and creates the `learnhub-api` web service.
5. In the new service, open **Environment** and add `FIREBASE_SERVICE_ACCOUNT_JSON` with the complete Firebase service-account JSON.
6. Save and wait for the service to become Live.
7. Open `https://YOUR-RENDER-SERVICE.onrender.com/health`. It must return JSON with `"status":"ok"`.

Create the Firebase service-account key in Firebase Console → Project settings → Service accounts → Generate new private key. Keep the JSON private. Put it only in Render's environment variable; never paste it into ChatGPT, GitHub source files, or the public website.

The Render service uses the free plan in the blueprint. Free services may sleep when idle, so the first API request can take longer to respond.

## 2. Configure GitHub Pages secrets

In the LearnHub repository, open Settings → Secrets and variables → Actions and create:

- `FIREBASE_CONFIG`: the Firebase **web app config** object (public client configuration).
- `LEARNHUB_API_URL`: the HTTPS base URL of the Render API service, for example `https://learnhub-api.onrender.com` (no trailing slash).

Then open Actions → **LearnHub — Build and Deploy** → Run workflow and select `feature/learnhub-production-upgrade`. A successful run publishes the updated website.

## 3. Firebase setup

1. Authentication → Sign-in method → enable Email/Password.
2. Authentication → Settings → Authorized domains → add `officialabi788-lab.github.io`.
3. Firestore Database → create a database.
4. Open Firestore Database → Rules and publish the contents of `firestore.rules` from this branch.
5. Create or use the admin account `mekumhb@gmail.com`, then verify that email address. The admin console and protected admin API require that exact verified email.

The Firebase web config is public and belongs in `FIREBASE_CONFIG`. The service-account private key is a separate, highly sensitive credential and belongs only in Render's `FIREBASE_SERVICE_ACCOUNT_JSON`.

## 4. Connect the existing Telegram bot

Do not deploy or start `bot/telegram_sync.py` as a second poller. Media uploads are handled by the existing Telegram polling loop in the private `telegram-ai-responder` repository on branch `feature/learnhub-media-integration`.

After reviewing and merging that pull request, add these environment variables to the existing Render Telegram bot service. Keep its existing `BOT_TOKEN`:

- `ADMIN_TELEGRAM_ID`: your Telegram numeric user ID.
- `LEARNHUB_GH_TOKEN`: fine-grained GitHub token with Contents read/write permission for `officialabi788-lab/learnhub-library`.
- `LEARNHUB_REPOSITORY`: `officialabi788-lab/learnhub-library`.
- `LEARNHUB_BRANCH`: `feature/learnhub-production-upgrade` until the LearnHub upgrade is merged; change to `main` after that.

Send the bot an MP4 video or PDF document with caption:

`Title | Category | Description`

Only the configured administrator can publish media. The bot uploads the file to the GitHub Release named `media-library`, updates `data/library.json` on the selected branch, and that push triggers the Pages deployment.

**Telegram Bot API limitation:** files downloaded through `getFile` are limited to 20 MB. Larger GitHub Release limits do not remove Telegram's download limit.

## 5. Student assessments and certificates

- Students register with full name, email and password.
- Students can browse, search and filter the library, open video/PDF materials and track progress.
- Video progress is updated through the API; a video is marked complete after 95% playback.
- E-books are marked finished by the learner after reading.
- The admin publishes exactly 10 multiple-choice questions per resource. Each question has four options.
- The API grades answers server-side. A score of 70% or higher is required to pass.
- The API issues a certificate only when the resource is complete and the learner has a passing attempt.
- PDF certificates include learner name, resource title, date, score and a unique verification ID. The public verification page checks the server-side certificate record.

Completion tracking is not proctored: a learner can still misrepresent having read an e-book, and browser playback cannot prove attention. Quiz answers and certificate issuance are server-graded/server-issued, not trusted from the browser.

## 6. Admin assessment JSON format

In the Admin Console, select a resource and paste an array of exactly 10 question objects into the Questions JSON field. Each object must use this structure:

```json
[
  {
    "question": "Which statement is correct?",
    "options": ["Option A", "Option B", "Option C", "Option D"],
    "correctIndex": 0
  }
]
```

Use four options for every question and set `correctIndex` to 0, 1, 2 or 3. The example above shows the structure for one question; the saved assessment must contain 10.

## 7. Security notes

- Never commit bot tokens, GitHub personal access tokens or Firebase service-account keys.
- If a Telegram bot token has ever appeared in a public repository, revoke it with @BotFather and replace the Render `BOT_TOKEN` value. Deleting it from the latest file does not remove it from Git history.
- Publish the updated Firestore rules before using assessments or certificates; they prevent browser clients from writing progress, quiz answers or certificate records directly.
