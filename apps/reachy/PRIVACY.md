# Privacy — Maxim on Reachy Mini

What this app reads, what it keeps, and what leaves your robot. This is the
source text for the Hugging Face Space listing (gate **P3** in
[reachy_mini_app.md](../../docs/plans/reachy_mini_app.md)).

**Draft — verify each claim against the shipped build before publishing.**
Every line below is a promise to a stranger about their home robot; anything
that cannot be verified in code should be cut rather than softened.

## The short version

Maxim runs **on your robot**. Its memory of you lives on the robot's own disk,
in `~/.maxim/`; this app never syncs or backs it up anywhere. The thinking is
done by a language model, usually on another machine, and what you type is sent
there together with the context Maxim adds, which can include what it remembers
of you. You choose where during setup:

| Setup choice              | Where thinking happens                                          | What leaves the robot                                                                       |
| ------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **Private & free** (mesh) | A computer you own, on your network or over your own tunnel     | Your words and that context go to **your** machine. Nothing goes to us or to a third party. |
| **Cloud key**             | The cloud provider whose key you paste (e.g. Anthropic, OpenAI) | Your words and that context go to **that provider**, under its privacy and retention rules. |

Those are the two choices setup offers. Maxim has no servers of its own, no
telemetry, no analytics, and no account.

One download happens whichever you choose: the first time the app starts, it
fetches the voice it speaks with (about 63 MB) from Hugging Face. Hugging Face
sees your network address, as with any download; nothing about you is sent.

## What the app can read

- **What you type** on the app's page.
- **The robot's health** — processor, memory, disk and temperature, shown on the
  page.

**This version does not listen or look.** You talk to Maxim by typing. Maxim does
not use the microphone or the camera, and it neither records nor sends audio or
video. The robot's own software (Pollen's SDK) does open the camera when the app
starts, and depending on how it connects it may open the microphone too. Maxim
never looks at or keeps what they pick up. It uses the speaker, to say the
sign-in code. When a later version
listens or looks, this page has to change first.

## What is stored on the robot

**`~/.maxim/`** holds what Maxim remembers:

- episodic memories of your sessions (what happened, what you chose),
- a model of you learned across sessions — the thing that makes it feel like it
  knows you,
- records of past runs, and the downloaded voice.

**`~/.config/maxim/`** holds how it is set up:

- configuration, including where it sends thinking work,
- your leader's access key or your cloud provider key,
- the console token that signs browsers in.

**Your API key is never stored in plain text inside the config file.** Setup
writes it to a separate mode-`0600` file and stores only a reference to that
path; pymaxim rejects inline plaintext keys at load time.

## Deleting what it knows

Stop the app first, then delete the directories on the robot:

- **`~/.maxim/`** — memories, the model of you, the lot.
- **`~/.config/maxim/`** — your keys and the sign-in token. **Deleting only
  `~/.maxim/` leaves these behind**, so delete both before you sell, lend or
  return the robot. A provider key also stays valid until you revoke it with the
  provider.

This app keeps no other copy. It cannot delete what was already sent to the
machine or provider that does the thinking; that is subject to their retention.
The robot's own system log can also hold messages from the app.

> **Not yet built:** in-app "forget everything" and "export what you know about
> me" buttons are planned (reachy_mini_app.md, additions #5) but do not exist in
> this build, and there is no memory-delete or memory-export verb on the app's
> API. Until they ship, deleting the directories is the honest answer — do not
> claim the buttons in a store listing.

## Two honest cautions

1. **Anyone on your network can reach the robot's control interface.** The
   Reachy daemon's control socket (`ws://<robot>:8000/ws/sdk`) has **no
   authentication** in the SDK versions this app targets, and the page this app
   serves is reachable from any browser on the same network. Treat the robot the
   way you would treat a smart speaker: fine on your home network, not on a
   public or shared one.

   The Maxim page itself **does** require a sign-in token (it is what can run
   Maxim, read its memory of you, and change where it thinks). The token lives
   on the robot, in a mode-`0600` file, and in each browser you sign in with. It
   is created the first time the app starts.

   The page uses plain `http://`, so the token and what you type cross your
   network **unencrypted**. Someone able to watch traffic on that network could
   read them, which is one more reason to keep the robot off shared networks.

   **How you sign in: the robot says a code out loud.** Press the button on the
   sign-in page and the robot speaks six digits; type them in within two
   minutes and that browser is signed in for good. The code is single-use, and
   five wrong guesses void it. What this does and does not protect:

   - **Being in earshot is the lock.** Anyone who can hear the robot and reach
     the page on your network can sign in — a housemate, an office neighbour,
     someone by an open window. If a code you asked for gets claimed by someone
     else first, you will see "no active code" rather than a sign-in.
   - **Do not pair on camera.** The code is a secret spoken aloud, so a live
     stream, a video call, a recording, or a smart speaker in the room leaks it
     in real time. Ask for the code when you are not broadcasting.
   - **Someone on your network can be a nuisance.** They can keep asking the
     robot to say new codes, which replaces yours. That is annoying, never a
     break-in, and always audible. If it happens, read the token directly on
     the robot with `maxim serve --show-token` and paste it instead.
   - **Rotating signs everyone out.** `maxim serve --rotate-token` on the robot
     invalidates every browser at once, which is how you revoke access.

2. **Cloud mode sends your words to a third party.** If you paste a provider
   key, your conversations are governed by that provider's policy, not by this
   app's. If that matters to you, use the mesh option — it is the default we
   recommend, and it is free.

## What this app never does

- No online account and no cloud sync of your memories.
- No analytics, telemetry, crash reporting, or usage tracking.
- No sending your data to the app's authors — there is nowhere for it to go.

Questions or a privacy concern: <https://github.com/dennys246/Maxim/issues> ·
docs at <https://docs.pymaxim.bio/>
