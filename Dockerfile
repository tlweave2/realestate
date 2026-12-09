FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN NEXT_TELEMETRY_DISABLED=1 npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
# python3 + pdfplumber parse the county tax list PDFs (scripts/parse_tax_list.py)
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip \
 && pip3 install --break-system-packages pdfplumber && rm -rf /var/lib/apt/lists/*
COPY --from=build /app ./
EXPOSE 3000
# Bring the tables up to date, then start the app.
CMD ["sh", "-c", "npm run db:migrate && npm start"]
