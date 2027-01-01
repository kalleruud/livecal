FROM oven/bun:1 AS dependencies
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production --ignore-scripts

FROM oven/bun:1-slim
WORKDIR /app

RUN mkdir -p /app/cache && chown bun:bun /app/cache

COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src

ENV NODE_ENV=production
ENV PORT=6699

USER bun
EXPOSE 6699

CMD ["bun", "run", "src/index.ts"]
