FROM node:20 AS deps

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm install --legacy-peer-deps

COPY . .

# Testes (vitest + SQLite em memória). Usado pelo deploy antes de publicar:
#   docker build --target test .
FROM deps AS test

RUN npx vitest --run --coverage=false

FROM deps AS build

ENV TZ=America/Cuiaba

# Build do TypeScript
RUN npm run build

EXPOSE 3002

# Produção: roda o JS compilado
CMD ["npm", "run", "start"]
