# Publishing Mercury for Android on Google Play

Everything the Play Console asks for on the first release, answered. Graphics are in this folder
(`icon-512.png`, `feature-graphic-1024x500.png`; their sources in `src/`). Screenshots go in
`screenshots/` (phone, 1080×2400 or similar, at least 2, up to 8).

## Build and sign

The upload key lives outside the repo, in `~/.mercury-signing/` (`mercury-upload.jks` and
`upload.properties`, mode 0600). **Back up both** (a password manager or an encrypted drive). If the
upload key is lost, Google can reset it, but that takes days.

```sh
apps/android/scripts/dev.sh bundleRelease      # → <build root>/app/outputs/bundle/release/app-release.aab
apps/android/scripts/dev.sh assembleRelease    # the same build as an APK, to try on a phone first
```

Each new upload needs a higher `versionCode` (`app/build.gradle.kts`).

Use **Play App Signing** (the default): Google holds the app signing key; we upload with ours.

## Order of releases

1. **Internal testing** first: no review wait, installs from the Play Store within minutes. Check
   pairing, chat, a voice call and notifications on a real phone from the Play build.
2. **Production** (or a closed test first, if the account is a personal one: Google then needs 12
   testers for 14 days before production).

## Store listing

- **App name:** Mercury
- **Short description (80):** Chat, talk and work with your own Mercury AI agent from your phone.
- **Category:** Productivity
- **Contact email:** mercury@cosmicstack.org · **Website:** https://mercuryagent.sh
- **Privacy policy:** https://mercuryagent.sh/privacy

**Full description:**

> Mercury is an open-source AI agent that you run yourself, on your own computer or server. This
> app connects your phone to your Mercury, so you can work with it from anywhere.
>
> You need Mercury running first. Install it free from mercuryagent.sh, then scan the pairing QR
> code it shows. There is no account to make.
>
> • Chat with your agent, with images, files and links, and watch each task as it happens
> • Talk to it: dictate, or start a hands-free voice call
> • Approve or decline what Mercury asks before it acts
> • Get notified when a task finishes or needs you
> • Your bots, artifacts and saved chats, all in one place
> • Switch between several Mercurys, at home and on a server
>
> Your conversations stay on your own Mercury. Cosmic Stack has no account, analytics or ads, and
> collects nothing. Mercury uses the AI provider you choose (for example OpenAI, Google or Anthropic)
> with your own key.

## App access (for Google's reviewers)

The app does nothing without a Mercury to connect to, so reviewers need one. **This is the most
likely reason for a rejection; don't submit to review without it.**

Run a review Mercury on a small cloud server reachable over HTTPS (for example
`review.mercuryagent.sh`), with:

- its own AI key with a low spending limit;
- no access to anything private: a fresh machine, no personal files, no real accounts or bots;
- permissions on Ask (not Allow All), so it can't do anything risky unattended;
- a device token made for the review (`mercury devices add "Play review" --platform android`), revoked afterwards with `mercury devices revoke <id>`.

Then choose "All or some functionality is restricted" and give these instructions:

> Mercury is a client for an AI agent the user runs on their own computer, so it needs a Mercury to
> connect to. We set one up for review.
>
> 1. Open the app and tap "Enter a code or token".
> 2. Address: https://review.mercuryagent.sh
> 3. Code or token: mdt_… (the token)
> 4. Tap Connect, then type a message, or tap the call button to talk.

Keep the review Mercury running until the app is approved, and for later updates.

## Content rating (IARC questionnaire)

Category: **All other app types** (not a game). Answers: no violence, sexual content, profanity,
drugs, gambling. Users can interact and share content: **No** (one person and their own agent;
nothing is shared with other users). Generative AI: **Yes**, with in-app reporting (the flag under
each reply). Expected rating: Everyone / PEGI 3.

## Target audience

18 and over (or 13+). Not designed for children; not in the Families programme.

## Ads

No ads.

## Data safety

- **Does the app collect or share user data?** Yes, collects (sent to the user's own Mercury and the
  AI provider they configured).
- **Is all data encrypted in transit?** No. The app allows plain HTTP to a Mercury on the user's
  own local network; over the internet it uses HTTPS.
- **Can users request deletion?** Yes: delete chats in the app; everything lives on the user's
  own Mercury.

| Data type | Collected | Shared | Optional | Purpose |
| --- | --- | --- | --- | --- |
| Messages: other in-app messages | Yes | No | No | App functionality |
| Audio: voice or sound recordings | Yes | No | Yes | App functionality |
| Photos and videos: photos | Yes | No | Yes | App functionality |
| Files and docs | Yes | No | Yes | App functionality |
| Device or other IDs | Yes | No | No | App functionality (pairing this device with the user's Mercury) |
| App info and performance: diagnostics | Yes | No | No | Analytics, by Google Play services' code scanner (Google's ML Kit disclosure) |

Not collected: location, contacts, personal info, financial info, health, web history, calendar.

## Permissions declarations

### Foreground services (Policy → App content → Foreground service permissions)

Each needs a description and a short video link (unlisted YouTube or Drive), screen-recorded on a
phone.

- **phoneCall** (`CallService`, with `MANAGE_OWN_CALLS`): "The user starts a voice call with their
  AI agent (the call button). The call is a self-managed VoIP call through Android Telecom, so it
  keeps running with the screen off or in another app, and headsets, the car and incoming phone calls
  work with it. It runs only during the call and stops when the user hangs up." Video: start a call,
  lock the phone, keep talking, hang up.
- **microphone** (same service): "During that user-started voice call, the microphone streams the
  user's voice to their agent while the app is in the background." Same video.
- **remoteMessaging** (`ConnectionService`): "While a task the user asked their agent to do is still
  running, or the user turned on Settings → Notifications → Stay connected, the app keeps its connection to the
  user's agent so the reply and its questions reach the user as messages. A notification shows the
  whole time, and the service stops as soon as nothing is running." Video: send a long task, leave
  the app, show the notification, then the reply arriving.

### Not used

- No `USE_FULL_SCREEN_INTENT`: Mercury's incoming calls ring as a high-priority notification.
  Google keeps full-screen intents for apps whose main purpose is calling or alarms.
- No camera permission (Google's code scanner runs in Play services), no location, no contacts,
  no SMS or call log, no all-files access, no accessibility service.

## Generative AI

Play's AI-generated content policy: the flag under every reply opens "Report this reply?", then an
email to mercury@cosmicstack.org with the reply in it. Reports should be answered.

## Before pressing "Send for review"

- [ ] The Play release build was installed from Internal testing and works: pair, chat, call,
      approve, notification
- [ ] https://mercuryagent.sh/privacy is live
- [ ] The review Mercury is up and its token is in App access
- [ ] Foreground service videos uploaded
- [ ] Data safety, content rating, target audience and ads forms done
- [ ] Screenshots (at least 2) uploaded
