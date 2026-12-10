FROM oven/bun:1-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
COPY assets ./assets
COPY scripts ./scripts
RUN mkdir -p /app/data
EXPOSE 8080
CMD ["bun", "src/index.ts"]
