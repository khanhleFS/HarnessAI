FROM node:22-bookworm-slim

ARG DSH_PACKAGE=@deepseek-ai/dsh

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
    gnupg \
  && mkdir -p -m 755 /etc/apt/keyrings \
  && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
    | tee /etc/apt/keyrings/githubcli-archive-keyring.gpg >/dev/null \
  && chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
    > /etc/apt/sources.list.d/github-cli.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends gh \
  && rm -rf /var/lib/apt/lists/*

RUN npm install -g "${DSH_PACKAGE}" && npm cache clean --force

WORKDIR /opt/dsh-jira-harness

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json cordis.patch.yml AGENTS.md ./
COPY src ./src
COPY skills ./skills
COPY agent-presets ./agent-presets
COPY templates ./templates
COPY scripts ./scripts

RUN npm run build && npm prune --omit=dev

RUN mkdir -p /home/node/.dsh /workspace \
  && chown -R node:node /home/node/.dsh /workspace /opt/dsh-jira-harness

USER node

ENV HOME=/home/node \
    DSH_HOME=/home/node/.dsh \
    HARNESS_STATE_DIR=/tmp/dsh-jira-harness

RUN node /opt/dsh-jira-harness/lib/cli.js install-presets /home/node/.dsh \
  && git config --global --add safe.directory /workspace

WORKDIR /workspace

ENTRYPOINT ["node", "/opt/dsh-jira-harness/lib/cli.js"]
CMD ["--help"]
