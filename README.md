# Slate Coasters

A shared Slate Coasters money pot for two or more people, styled like a banking app. It shows the balance, lets you add or remove money (and type sums like `(150+50)×3 − 100÷4`, which follow BODMAS), keeps a log of every change, and has a host.

## Deploy on Vercel (about 5 minutes)

1. Push this folder to a GitHub repo, then in Vercel choose **Add New → Project** and import it. Leave Framework Preset set to **Other**. There's no build step.
2. **Storage:** in the project, open **Storage → Create → Blob**, keep it **Private**, and connect it to the project. This is Vercel's own storage, free on Hobby, and it adds `BLOB_STORE_ID` (or `BLOB_READ_WRITE_TOKEN` on older stores) automatically. Everything is kept in one small file, `slate-coasters/ledger.json`.
3. **Environment variables** (Settings → Environment Variables):
   | Name | Required | What it does |
   |---|---|---|
   | `APP_PASSWORD` | yes | The password you both type to log on (8+ characters) |
   | `SESSION_SECRET` | no | 32+ random characters to sign sessions. If unset, a random secret is generated and kept in Blob storage |
   | `CURRENCY_NAME` | no | Defaults to `Slate Coasters` |
   | `CURRENCY_SYMBOL` | no | Defaults to `S` |
   | `BLOB_ACCESS` | no | Set to `public` only if your Blob store is public (default `private`) |
4. **Redeploy** (Deployments → ⋯ → Redeploy). Vercel only applies new or changed variables to new deployments.

If the Blob store isn't connected, the app shows a yellow warning, because balances would otherwise be lost.

## How it works

- **Log on:** type your name, then the shared password. The app knows who you are from your name (any capitalisation). Names match whatever the capitals or spaces. A name it has never seen first asks "Are you already in the pot?" so a typo can't create a second you; otherwise it joins as a new person (up to 8). Everyone can see who's in the pot on the home page. Wells can merge duplicates under Manage → Edit people, which keeps the balance as it is.
- **Setup:** the first person to log on sets the opening balance and becomes the host.
- **Profile picture:** new people are asked for a picture (they can skip it, and change it later under Manage). Its main colour tints your profile panel, Spotify-style; on dark colours the text turns white.
- **Chart:** the balance history can show all time, this year, this month or this week. Hover (or touch) to see the balance at any point and the payment that changed it; drag across the chart to zoom in.
- **Pay in and take out:** enter an amount (sums like `(150 + 50) × 3` work and follow BODMAS), check the details, then confirm.
- **Statement:** every transaction is listed by day with who made it, the time and the balance afterwards. Tap one for full details.
- **Wells only:** changing the host, renaming or removing people, logging off all devices and closing the pot can only be done by the person named Wells (`OWNER_NAME` changes this). Everyone else doesn't see these options, and the server refuses them. Set `OWNER_PASSWORD` to make logging on as Wells need its own password.

## Security

- **Password** comes from `APP_PASSWORD` (at least 8 characters). It is never stored or sent anywhere else.
- **Brute-force protection:** 5 wrong attempts lock that device for 15 minutes, doubling for each further failure. 25 failures from anywhere in 15 minutes pause logging on for everyone. IP addresses are hashed, never stored.
- **Sessions** are signed with a random secret kept in private storage (or `SESSION_SECRET` if you set one, 32+ characters), never with the password. They last 30 minutes, renew while you use the app, and end after 8 hours regardless.
- **Logged off automatically** after 10 minutes without activity (with a warning at 9), after 5 minutes in the background, and when the tab or app is closed.
- **Log off all devices** (host only) rotates the signing secret so every session ends.
- After logging on you see when the pot was last logged on to, and how many failed attempts there were since.
- Strict security headers: Content-Security-Policy with no third-party code, HSTS, no framing, no referrer.

## Local development

```bash
APP_PASSWORD=test12345 node dev-server.js   # http://localhost:3000 (in-memory storage)
npm test                              # calculator tests
```
