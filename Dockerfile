FROM node:24-slim
WORKDIR /app
COPY --chown=node:node . /app
USER node
CMD ["node", "mcp/server.mjs"]
