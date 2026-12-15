# Build from the repo root:  docker build -f deploy/fly/Dockerfile .
FROM node:22-alpine
WORKDIR /app
COPY experiment/runs/3-pis/game/server.mjs experiment/runs/3-pis/game/index.html ./
COPY deploy/fly/start.mjs ./
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["node", "start.mjs"]
