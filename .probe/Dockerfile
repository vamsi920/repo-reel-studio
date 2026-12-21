FROM node:24-slim AS rea
RUN npm install --prefix /opt/rea --omit=dev --no-audit --no-fund rea-agents@6.7.0 && cp "$(command -v node)" /opt/rea/node
FROM ghcr.io/openhands/agent-server:1.42.1-python
USER root
COPY --from=rea /opt/rea /opt/rea
RUN printf '#!/bin/sh\nexec /opt/rea/node /opt/rea/node_modules/rea-agents/scripts/rea.mjs "$@"\n' > /usr/local/bin/rea && chmod +x /usr/local/bin/rea
