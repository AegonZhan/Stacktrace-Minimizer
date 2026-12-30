FROM node:24-slim
WORKDIR /app
COPY . /app
RUN chmod -R a-w /app
USER node
CMD ["node", "mcp/server.mjs"]
