FROM node:20-slim

WORKDIR /app

COPY backend/package*.json ./backend/
RUN cd backend && npm ci --omit=dev

COPY backend ./backend
COPY frontend ./frontend

RUN mkdir -p /app/uploads /app/video-uploads /app/temporary-checks && chmod -R 777 /app/uploads /app/video-uploads /app/temporary-checks

ENV NODE_ENV=production
ENV AUTO_START_AI=false

EXPOSE 5000

CMD ["node", "backend/server.js"]
