# Hosted Mercury Agent image

`Dockerfile.hosted` builds a Mercury Agent that runs with no terminal and no
browser pairing. Mercury Cloud starts one per hosted customer.

## Build

```sh
docker build -f docker/Dockerfile.hosted -t mercury-agent-hosted .
```

## Run

```sh
docker run --rm \
  -e MERCURY_CLOUD_AGENT_ID=<agent uuid> \
  -e MERCURY_CLOUD_AGENT_API_KEY=<mcapk_… key> \
  -v mercury-data:/data \
  mercury-agent-hosted
```

| Variable | Required | Meaning |
|---|---|---|
| `MERCURY_CLOUD_AGENT_ID` | yes | The agent's id in Mercury Cloud. |
| `MERCURY_CLOUD_AGENT_API_KEY` | yes | Its long-lived agent key. Cloud issues one per agent. |
| `MERCURY_CLOUD_API_URL`, `MERCURY_CLOUD_WS_URL` | no | Cloud API and WebSocket addresses, when not production. Set both: the WebSocket address is not derived from the API one. |
| `MERCURY_CLOUD_MODEL` | no | The model to start on, read on first boot only. Cloud sets it; the built-in default is `mercury-flash`. |
| `MERCURY_OWNER_NAME`, `MERCURY_AGENT_NAME` | no | Names written on first boot only. |

## How it starts

1. First boot: `mercury setup --headless` writes `/data/mercury.yaml`.
2. `mercury start --daemon` runs the agent in the foreground.
3. With an agent id and key but no saved session, the agent redeems the key
   for one (`src/cloud/hosted-auth.ts`), saves it, and connects to Cloud.

## Notes

- Everything the agent keeps is under `/data`. Anything written elsewhere is
  lost when the container is replaced.
- It runs as uid 10001, not root.
- The agent's own web app listens on 127.0.0.1 inside the container only.
- Logs go to the container's output at `info` level (`LOG_LEVEL`), with secrets redacted.
- No browser is installed, so browser automation is unavailable in this image.
