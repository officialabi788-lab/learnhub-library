# LearnHub — production setup

## Platform

- Frontend: GitHub Pages
- Backend: Supabase project `tsmuuppwdytwhmfykjzi` (Frankfurt / eu-central-1)
- Database: Supabase Postgres with Row Level Security
- Authentication: Supabase Auth (email/password)
- Storage: `course-media` and `learner-avatars`
- Server functions: `issue-certificate` and `verify-certificate`
- Telegram publisher: the scheduled `telegram-publisher` job in `.github/workflows/elearning-library.yml`

The browser uses only the Supabase project URL and publishable key in `js/supabase-config.js`. Never put the service-role key or Telegram bot token in frontend code.

## Supabase Auth

1. Enable Authentication → Providers → Email.
2. Configure email confirmation and password policy.
3. Add the GitHub Pages domain to Authentication → URL Configuration → Redirect URLs.
4. The signup trigger creates the learner profile. Authorization is based on the verified administrator email in the database policy, not user-editable profile metadata.

## GitHub Actions secrets

Add these under the LearnHub repository's Settings → Secrets and variables → Actions:

- `BOT_TOKEN`: newly rotated Telegram BotFather token.
- `ADMIN_TELEGRAM_ID`: numeric Telegram user ID authorized to upload/publish.
- `SUPABASE_URL`: `https://tsmuuppwdytwhmfykjzi.supabase.co`.
- `SUPABASE_SERVICE_ROLE_KEY`: Supabase server-side service-role key. Keep it secret.
- `GEMINI_API_KEY`: optional; enables the existing AI auto-reply behavior.
- `TELEGRAM_CHANNEL_ID`: optional; publishes approved uploads to a Telegram channel.

Do not paste secrets into chat or commit them to either repository. The service-role key is used only by the GitHub Actions worker and must never be added to `js/supabase-config.js`.

## Guided Telegram publishing

The bot accepts MP4 videos and PDF documents from the configured administrator. It uses per-user draft records in `content_drafts` and guides the administrator through:

1. Confirm upload.
2. Enter title.
3. Enter description.
4. Enter category.
5. Review preview.
6. Publish, edit a field, or cancel.

Published files are uploaded to the public `course-media` bucket and their metadata is inserted into `library_resources`. The LearnHub page refreshes the library automatically. Telegram Bot API downloads are limited to 20 MB for this bot.

Only the LearnHub `telegram-publisher` workflow should poll this bot token. Do not enable a second `getUpdates` poller.

## Learning and certificates

- Profiles and progress synchronize through Supabase.
- Guest progress remains local until the learner signs in.
- Courses, modules, lessons, enrollments, lesson progress and quiz attempts are stored in Postgres.
- `issue-certificate` requires authentication, enrollment and completion of every lesson in a published course.
- `verify-certificate` checks a public certificate number and returns the verification record.
- The old resource-library completion certificate remains a local completion record; only certificates issued by the server function are verifiable credentials.

## Database security

RLS is enabled on every exposed public table. The Telegram worker uses the service-role key server-side to publish drafts and files; browser clients never receive that key. Review Supabase Security Advisors after schema changes.
