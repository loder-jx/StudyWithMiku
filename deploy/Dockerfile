FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_METING_API=""
ENV VITE_METING_API=${VITE_METING_API}
RUN npm run build

FROM node:24-alpine AS server
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY shared ./shared
ENV HOST=0.0.0.0 PORT=8787 ROOM_STATE_FILE=/data/room.json
CMD ["node", "server/index.js"]

FROM caddy:2-alpine AS web
COPY --from=build /app/dist /srv
