# Slate Coasters

A shared Slate Coasters money pot for two or more people, styled like a banking app. It shows the balance, lets you add or remove money (and type sums like `(150+50)×3 − 100÷4`, which follow BODMAS), keeps a log of every change, and has a host.

## Deploy on Vercel (about 5 minutes)

1. Push this folder to a GitHub repo, then in Vercel choose **Add New → Project** and import it. Leave Framework Preset set to **Other**. There's no build step.
2. **Storage:** in the project, open **Storage → Create → Blob**, keep it **Private**, and connect it to the project. This is Vercel's own storage, free on Hobby, and it adds `BLOB_READ_WRITE_TOKEN` automatically. Everything is kept in one small file, `slate-coasters/ledger.json`.
3. **Environment variables** (Settings → Environment Variables):
   | Name | Required | What it does |
   |---|---|---|
   | `APP_PASSWORD` | yes | The password you both type to open the app |
   | `SESSION_SECRET` | no | A long random string used to sign sessions (defaults to the password) |
   | `CURRENCY_NAME` | no | Defaults to `Slate Coasters` |
   | `CURRENCY_SYMBOL` | no | Defaults to `S` |
   | `BLOB_ACCESS` | no | Set to `public` only if your Blob store is public (default `private`) |
4. **Redeploy** so the variables take effect, then open the site.

If the Blob store isn't connected, the app shows a yellow warning, because balances would otherwise be lost.

## How it works

- **Password:** you need it every time you open the app in a new tab or relaunch it. The app also locks after 5 minutes in the background. Sessions expire after 12 hours.
- **Setup:** on first open, set the starting amount, add people and pick the host.
- **Who's who:** each device remembers which person is using it, so the log shows who did what.
- **Host:** only the host can hand hosting to someone else, edit people or reset the pot. Host changes appear in the log.
- **Sums:** `+ − × ÷ ^ ( ) %` are supported, plus implicit multiplication like `2(3+4)`. The server checks every sum again; it never uses `eval`.
- **Live:** the balance refreshes every few seconds, so you both see each other's changes.

## Local development

```bash
APP_PASSWORD=test node dev-server.js   # http://localhost:3000 (in-memory storage)
npm test                              # calculator tests
```
