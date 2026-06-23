# Audio Stream Relay

A minimal WebRTC signaling relay for direct, low-latency stereo audio between
[cables.gl](https://cables.gl) patches. It is the backend for the
`Ops.Team.AudioStreaming.AudioStreamSend` and `Ops.Team.AudioStreaming.AudioStreamReceive` ops.

The complete relay deploys as one Cloudflare Worker on the free tier. No custom
domain, SFU, TURN server, VPS, or audio relay is required. Audio never touches
the Worker — only WebRTC offers, answers, and ICE candidates pass through it.

This repository is a stripped-down sibling of the `internetAudioStream` project:
the sender/listener website, public stream directory, and HMAC ticket flow are
removed. What remains is pure signaling plus one shared publish password.

## Architecture

```text
https://<your-worker>.<your-subdomain>.workers.dev
  └── Cloudflare Durable Object: WebRTC signaling metadata only (one per room)

Cloudflare STUN
  └── Public-address discovery only

Sender patch ───── direct WebRTC audio ───── Listener patch 1
             ├──── direct WebRTC audio ───── Listener patch 2
             └──── direct WebRTC audio ───── Listener patch N
```

Only `/room/<id>` requests execute the Worker:

- `/room/<id>` — WebSocket: signaling for one room; plain GET: room status
  (`{ "publisher": true | false }`)

`<id>` is a 43-character base64url token. The cables ops derive it from the
human room name you type as `base64url(SHA-256(name))`, so both ends connect by
typing the same name. The name itself never appears in URLs or logs.

## Room model and authorization

- **Listening is open.** Anyone who knows the relay URL and a room name can
  receive that room. This matches the original project's design.
- **Publishing is gated by one shared password.** When the `PUBLISH_PASSWORD`
  secret is set, a publisher WebSocket connection is rejected (HTTP 403) unless
  it presents the matching password, compared timing-safely with a ~0.8 s delay
  on mismatch. Listeners need no password.
- **One publisher per room.** A second sender on the same room is refused, so
  nobody can clash with a live broadcast.
- If `PUBLISH_PASSWORD` is **not** set, publishing is open too. That is handy
  for local testing — set the secret before exposing the Worker publicly.

The publish password lives in the Send op's config inside your own patch. Keep
that patch private; an exported patch would carry the password in it.

## Connectivity

The relay configures Cloudflare's free STUN endpoint only
(`stun:stun.cloudflare.com:3478`). STUN discovers public addresses but never
transports audio, and no TURN fallback exists — so audio is always peer to peer.
Direct connections can fail behind symmetric NAT, carrier-grade NAT, corporate
firewalls, or blocked UDP. This is intentional: adding TURN would relay audio
through an online service.

## Runtime

The project pins Node.js 24.16.0 LTS in `.mise.toml`.

```bash
cd /path/to/cablesAudioStreamRelay
mise trust
mise install
mise exec -- node --version
```

`.npmrc` disables dependency lifecycle scripts so Wrangler's prebuilt Apple
Silicon packages are used directly, avoiding an npm 11 `sharp` install race.

## First deployment

Choose your Worker name in `wrangler.jsonc` (`"name"`), then from the project
root:

```bash
mise exec -- npm install
mise exec -- npm run check
mise exec -- npm run login
mise exec -- npm run deploy
```

`deploy` creates the Worker and its SQLite-backed Durable Object namespace and
prints the public HTTPS address:

```text
https://<your-worker>.<your-subdomain>.workers.dev
```

Then set the publish password (recommended before exposing the Worker):

```bash
mise exec -- npm run password
```

Wrangler prompts for the value and applies it to the live Worker immediately, no
redeploy needed. Alternatively set `PUBLISH_PASSWORD` as an encrypted **Secret**
under **Workers & Pages → your Worker → Settings → Variables and Secrets**.

## Local development

```bash
mise exec -- npm install
mise exec -- npm run dev
```

Wrangler prints a local address and reads `PUBLISH_PASSWORD` from `.dev.vars`
(gitignored; ships with `"dev-password"`).

## Tests

```bash
mise exec -- npm test
```

Covers the room/client/signal validation and the timing-safe password compare.

## Using it from cables

In both ops set **Server URL** to your Worker address (the op accepts either the
`https://…` or `wss://…` form). Use the same **Room** name on the sender and on
every receiver. In the Send op also set **Publish Password** to match the
Worker's `PUBLISH_PASSWORD`. See the ops' own README for wiring details.
