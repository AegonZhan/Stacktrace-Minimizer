FROM node:24-slim
LABEL io.modelcontextprotocol.server.name="io.github.aegonzhan/stacktrace-minimizer"
WORKDIR /app
COPY . /app
RUN chmod -R a-w /app
USER node
CMD ["node", "mcp/server.mjs"]
