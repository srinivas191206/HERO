FROM node:20-alpine AS backend-build
WORKDIR /app/backend
RUN apk add --no-cache python3 make g++
COPY backend/package*.json ./
RUN npm ci
COPY backend/ ./
RUN npm run build

FROM node:20-alpine AS frontend-build
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM node:20-alpine
WORKDIR /app
COPY --from=backend-build /app/backend/dist ./backend/dist
COPY --from=backend-build /app/backend/node_modules ./backend/node_modules
COPY --from=backend-build /app/backend/package.json ./backend/package.json
COPY --from=frontend-build /app/frontend/out ./frontend/out
COPY scripts/serve-offline.js ./scripts/serve-offline.js
EXPOSE 5001 3005
CMD ["node", "-e", "const {spawn}=require('child_process');const b=spawn('node',['backend/dist/index.js'],{stdio:'inherit'});const w=spawn('node',['scripts/serve-offline.js'],{stdio:'inherit'});const stop=(sig)=>{b.kill(sig);w.kill(sig);};process.on('SIGTERM',()=>stop('SIGTERM'));process.on('SIGINT',()=>stop('SIGINT'));const onExit=(code)=>{stop('SIGTERM');process.exit(code??1);};b.on('exit',onExit);w.on('exit',onExit);"]
