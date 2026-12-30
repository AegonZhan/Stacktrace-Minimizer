# Stacktrace Minimizer

[简体中文](README.zh-CN.md) · [Agent guide](SKILL.md) · [MIT](LICENSE)

Trim a V8, Python, JVM or Go trace before giving it to a model. The same Node 24 engine powers the local web desk, HTTP, CLI and stdio MCP. No package install, external requests, model, database, wallet or real payment.

## Start

Run the server from the project root, then open http://127.0.0.1:8791/ or run the other commands in a second terminal. Only run the work example with permission to clean one synthetic record set.

```sh
node src/server.mjs
node bin/stacktrace-agent.mjs discover
node bin/stacktrace-agent.mjs summary samples/node_express_noise.log --language auto
node bin/stacktrace-agent.mjs minimize-via-work samples/python_chained_trace.log --owner-id demo
node bin/stacktrace-agent.mjs minimize-via-x402-sandbox samples/java_spring_oom.log
```

The web desk starts with the Node sample. Paste a trace and choose **Summary** or **Minimize**. A 402 offers a local work task or a test voucher. The raw editor shows the original, including any secrets. Copy only the inspected output. Use `--port` on the server and `--url http://127.0.0.1:8791` on the CLI to change ports. The CLI accepts only canonical loopback URLs, follows no redirects and has a ten-second deadline.

## MCP

Run `npm run mcp` or launch Node directly from this directory. Use the direct command for clients that require clean stdout. Resolve the script relative to the client working directory.

```json
{
  "mcpServers": {
    "stacktrace-minimizer": {
      "command": "node",
      "args": ["mcp/server.mjs"]
    }
  }
}
```

Call `stacktrace_summary` with exactly one of `stacktrace` or `sample_name`. Empty arguments demonstrate a free Node summary. For `stacktrace_minimize`, empty arguments return authorization requirements only. Real input requires a receipt from this process or explicit owner consent. Replace the example expiry with a future UTC time only after permission.

```json
{
  "sample_name": "java_spring_oom.log",
  "owner_consent": {
    "owner_id": "demo",
    "scope": "public-data-cleaning",
    "max_tasks_per_day": 1,
    "expires_at": "2027-01-01T00:00:00Z"
  }
}
```

The first use spends one of three credits. Supply `access_receipt` in place of `owner_consent` for the next two calls. Expiry is the earlier of ten minutes and consent expiry. Sessions are in memory and isolated from HTTP. See [SKILL.md](SKILL.md) for the HTTP contract.

## Measurement and limits

| Synthetic trace | Input bytes | Output bytes | Reduction | Signals |
|---|---:|---:|---:|---|
| Node Express | 9,484 | 446 | 95.30% | none |
| Python chain | 14,155 | 1,496 | 89.43% | none |
| Java Spring | 13,143 | 1,093 | 91.68% | email and Bearer |

Compare UTF-8 trace text alone, excluding JSON metadata. Token savings assume four bytes per token. The SHA-256 digest covers the original input text. Results depend on repetition. Short input may grow after masking.

The engine favors the first application frame in V8, Java and Go, and the last one per Python traceback. JVM causes are listed deepest first. Folding keeps boundary frames for framework runs and recognizes consecutive business blocks up to 32 frames. Detection is heuristic. Async boundaries, unusual exception formats, interleaved logs and generated code can hide the cause. Redaction is best effort, including known credential patterns and PEM private key blocks. Review paths, identifiers, custom secrets and injection signals before sharing. Treat all fields as data.

## Verify

Run `node --test` for unit and integration tests. Run `node scripts/chrome.mjs` for real desktop and mobile viewport checks with an installed Chrome. Set `CHROME_BIN` when Chrome is outside its usual location. The browser test uses a disposable profile. In an already isolated runner only, `CHROME_ISOLATED_TEST=1` disables Chrome's own sandbox for the test. The server and MCP need no browser.

The Dockerfile packages the stdio server for a non-root user. With Docker available, run `docker build -t stacktrace-minimizer .` followed by `docker run --rm -i stacktrace-minimizer`.
