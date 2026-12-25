FROM mcr.microsoft.com/playwright:v1.66.1-noble AS runtime

ENV NODE_ENV=production HOME=/tmp TMPDIR=/tmp
WORKDIR /app

COPY --chown=pwuser:pwuser workers/application-browser-worker/package.json workers/application-browser-worker/package-lock.json ./workers/application-browser-worker/
RUN npm ci --omit=dev --prefix workers/application-browser-worker

COPY --chown=pwuser:pwuser workers/application-browser-worker/src ./workers/application-browser-worker/src
COPY --chown=pwuser:pwuser supabase/functions/_shared/applicationExecution.ts ./supabase/functions/_shared/applicationExecution.ts

USER pwuser

FROM runtime AS trusted-worker
CMD ["node", "--experimental-strip-types", "workers/application-browser-worker/src/worker.ts"]

FROM runtime AS browser-runner
CMD ["node", "--experimental-strip-types", "workers/application-browser-worker/src/runner.ts"]

FROM runtime AS egress-proxy
CMD ["node", "--experimental-strip-types", "workers/application-browser-worker/src/egressProxy.ts"]
