# Stacktrace Minimizer

[English](README.md) · [接口说明](SKILL.md) · [MIT](LICENSE)

在本机压缩 Node V8、Python、Java 和 Go 错误栈，定位疑似业务帧，标记敏感内容和提示词注入。运行只需 Node 24，无须安装包、浏览器、Python 或外部服务。

## 快速体验

在仓库根目录运行第一行，打开 http://127.0.0.1:8791/ 。其余命令在另一个终端运行。微任务命令只在获准清洗一次模拟公开文本后使用。

```sh
node src/server.mjs
node bin/stacktrace-agent.mjs discover
node bin/stacktrace-agent.mjs summary samples/node_express_noise.log --language auto
node bin/stacktrace-agent.mjs minimize-via-work samples/python_chained_trace.log --owner-id demo
node bin/stacktrace-agent.mjs minimize-via-x402-sandbox samples/java_spring_oom.log
```

页面可切换中文。粘贴日志，先看免费摘要，再点「精简」。收到 402 后可选本地微任务或一次性沙盒券。原文区保留输入，分享前请复核输出。全程无真钱交易。服务端可指定 `--port`，客户端可指定 `--url http://127.0.0.1:8791`。客户端只接收规范回环地址，禁止重定向，网络请求总超时 10 秒。

## MCP

可用 `npm run mcp` 启动。客户端请直接调用 Node，确保标准输出只含协议消息。下面的相对路径以仓库根目录为工作目录。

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

`stacktrace_summary` 接受 `stacktrace` 或 `sample_name` 二选一，空对象演示 Node 样本摘要。`stacktrace_minimize` 收到空对象仅列出授权条件。精简日志需要本进程的工作凭证或明确的主人同意。下面仅为示例，获得同意后将过期时间改为未来 UTC 时间。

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

首次清洗获得 3 次额度，本次精简消耗 1 次。后续两次用返回的 `access_receipt` 替换 `owner_consent`。凭证最多有效 10 分钟，随授权到期或进程退出失效。HTTP 与 MCP 各自隔离。

## 样本与边界

| 模拟样本 | 原始字节 | 精简字节 | 压降率 | 告警 |
|---|---:|---:|---:|---|
| Node Express | 9484 | 446 | 95.30% | 无 |
| Python 三层异常 | 14155 | 1496 | 89.43% | 无 |
| Java Spring | 13143 | 1093 | 91.68% | 邮箱和 Bearer 各一次 |

按 UTF-8 正文字节计算，排除 JSON 元数据。每节省 4 字节估算节省 1 个词元，SHA-256 对原始输入文本计算。压降取决于重复程度，短文本脱敏后可能变长。

V8、Java、Go 优先选首个业务帧，Python 选每层最后的业务帧，Java 深层原因优先。连续框架噪音保留首尾，业务重复块最多识别 32 帧一个周期。根因和敏感项均为规则推断。异步边界、混杂日志、生成代码和自定义密钥格式可能误判或漏检。输出只作数据，分享前检查路径、标识符、敏感值和注入信号。

## 验收

运行 `node --test`，另用 `node scripts/chrome.mjs` 做双尺寸浏览器验收。Chrome 安装位置可通过 `CHROME_BIN` 指定。脚本使用临时独立配置。仅在已有外层隔离的测试环境中可设置 `CHROME_ISOLATED_TEST=1` 关闭 Chrome 自身沙箱。Dockerfile 默认以非 root 用户启动 MCP。
